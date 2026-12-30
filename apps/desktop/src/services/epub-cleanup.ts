// Text transforms for the EPUB studio. They work on the raw XML string and must
// leave markup, entities and code blocks exactly as they were.

const MARKUP = /(<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(?:"[^"]*"|'[^']*'|[^'">])*>|&(?:#\d+|#x[0-9a-fA-F]+|\w+);)/i;
const PROTECTED_TAG = /^<(\/?)(script|style|pre|code)\b/i;

function mapText(source: string, transform: (text: string) => string): string {
  let protectedDepth = 0;
  return source.split(MARKUP).map((part, index) => {
    if (index % 2 === 0) return protectedDepth > 0 ? part : transform(part);
    const tag = PROTECTED_TAG.exec(part);
    if (tag && !part.endsWith('/>')) protectedDepth = Math.max(0, protectedDepth + (tag[1] ? -1 : 1));
    return part;
  }).join('');
}

function punctuate(text: string): string {
  return text
    .split(/(\s+)/)
    .map((word) => /:\/\/|@|www\./i.test(word) ? word : word
      .replace(/([,;:!?])(?=\p{L})/gu, '$1 ')
      .replace(/(\p{Ll})\.(?=\p{Lu}\p{Ll})/gu, '$1. '))
    .join('')
    .replace(/[ \t\u00a0]+([,;:!?])/g, '$1')
    .replace(/([,;!?])(?=\p{L})/gu, '$1 ')
    .replace(/[ \t\u00a0]+\.(?=\s|$|["”’)])/g, '.')
    .replace(/--/g, '—');
}

export function fixPunctuation(source: string): string {
  return mapText(source, punctuate);
}

const INDENT_STYLE = '<style id="vt-indent" type="text/css">p { text-indent: 1.5em; line-height: 1.7; margin-bottom: 0.8em; }</style>';

export function addIndentStyle(source: string): string {
  let result = source
    .replace(/\uFFFD/g, '')
    .replace(/<span\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi, (tag) => tag.replace(/\sstyle="([^"]*)"/i, (_all, style: string) => {
      const kept = style.replace(/\s*font-family\s*:(?:&\w+;|[^;])*;?/gi, '').trim();
      return kept ? ` style="${kept}"` : '';
    }))
    .replace(/(<br\s*\/?>\s*){3,}/gi, '<br/><br/>');
  if (!result.includes('id="vt-indent"')) {
    result = result.replace(/<\/head>/i, () => `${INDENT_STYLE}\n</head>`);
  }
  return result;
}

export interface OpfMetadata {
  title: string;
  authors: string[];
  language: string;
  description: string;
}

const xmlEscape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const insertIntoMetadata = (opf: string, element: string) =>
  opf.replace(/<metadata\b[^>]*>/i, (open) => `${open}\n    ${element}`);

function setElement(opf: string, name: string, value: string): string {
  if (!value.trim()) return opf;
  const existing = new RegExp(`(<${name}\\b[^>]*(?<!/)>)[\\s\\S]*?(</${name}>)`, 'i');
  const escaped = xmlEscape(value.trim());
  return existing.test(opf)
    ? opf.replace(existing, (_all, open: string, close: string) => open + escaped + close)
    : insertIntoMetadata(opf, `<${name}>${escaped}</${name}>`);
}

function setAuthors(opf: string, authors: string[]): string {
  if (!authors.length) return opf;
  const creator = /<dc:creator\b[^>]*?(?:\/>|>[\s\S]*?<\/dc:creator>)/gi;
  const idOf = (element: string) => /\sid="([^"]*)"/.exec(element)?.[1];
  // Translators, illustrators, etc. are creators too; only authors are edited.
  const roleOf = (element: string) => {
    const inline = /\sopf:role="([^"]*)"/.exec(element)?.[1];
    const id = idOf(element);
    const refined = id && new RegExp(`<meta\\b(?=[^>]*refines="#${id}")(?=[^>]*property="role")[^>]*>([^<]*)<`).exec(opf)?.[1];
    return (inline || refined || 'aut').trim();
  };
  const existing = (opf.match(creator) ?? []).filter((element) => roleOf(element) === 'aut');
  if (!existing.length) {
    return insertIntoMetadata(opf, authors.map((name) => `<dc:creator>${xmlEscape(name)}</dc:creator>`).join('\n    '));
  }

  const removedIds: string[] = [];
  let index = 0;
  let result = opf.replace(creator, (element) => {
    if (roleOf(element) !== 'aut') return element;
    const position = index++;
    if (position >= authors.length) {
      const id = idOf(element);
      if (id) removedIds.push(id);
      return '';
    }
    const open = /^<dc:creator\b[^>]*?(?=\/?>)/i.exec(element)![0];
    const name = xmlEscape(authors[position]);
    const unchanged = element.includes(`>${name}</dc:creator>`);
    let updated = `${unchanged ? open : open.replace(/\sopf:file-as="[^"]*"/, '')}>${name}</dc:creator>`;
    if (position === existing.length - 1) {
      updated += authors.slice(existing.length)
        .map((extra) => `\n    <dc:creator>${xmlEscape(extra)}</dc:creator>`).join('');
    }
    return updated;
  });
  for (const id of removedIds) {
    result = result.replace(new RegExp(`<meta\\b[^>]*refines="#${id}"[^>]*?(?:/>|>[^<]*</meta>)`, 'g'), '');
  }
  return result;
}

export function setOpfMetadata(opf: string, metadata: OpfMetadata): string {
  let result = setElement(opf, 'dc:title', metadata.title);
  result = setAuthors(result, metadata.authors.map((name) => name.trim()).filter(Boolean));
  result = setElement(result, 'dc:language', metadata.language);
  return setElement(result, 'dc:description', metadata.description);
}

/** Resolves an href inside the EPUB; null for external or non-file links. */
function resolvePath(from: string, href: string): string | null {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(href)) return null;
  const parts = from.split('/').slice(0, -1);
  for (const segment of href.split(/[?#]/)[0].split('/')) {
    if (segment === '..') parts.pop();
    else if (segment && segment !== '.') {
      try { parts.push(decodeURIComponent(segment)); } catch { parts.push(segment); }
    }
  }
  return parts.join('/');
}

/** The preview iframe has no base URL, so stylesheets and images are inlined. */
export async function buildPreview(
  html: string,
  relativePath: string,
  readText: (path: string) => Promise<string>,
  readDataUrl: (path: string) => Promise<string>,
): Promise<string> {
  const pattern = /<link\b[^>]*>|<(?:img|image)\b[^>]*>/gi;
  const tags = html.match(pattern) ?? [];
  const replacements = await Promise.all(tags.map(async (tag) => {
    try {
      if (/^<link/i.test(tag)) {
        const href = /\shref="([^"]*)"/i.exec(tag)?.[1];
        const file = href && /stylesheet/i.test(tag) ? resolvePath(relativePath, href) : null;
        return file ? `<style>${await readText(file)}</style>` : tag;
      }
      const source = /\s(?:src|xlink:href|href)="([^"]*)"/i.exec(tag);
      const file = source ? resolvePath(relativePath, source[1]) : null;
      if (!file) return tag;
      const url = await readDataUrl(file);
      return tag.replace(source![0], () => source![0].replace(`"${source![1]}"`, () => `"${url}"`));
    } catch {
      return tag; // a missing resource must not break the whole preview
    }
  }));
  let index = 0;
  return html.replace(pattern, () => replacements[index++]);
}
