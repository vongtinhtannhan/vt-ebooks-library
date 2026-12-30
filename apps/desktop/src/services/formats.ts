/** Which reader opens which format. */
export const COMIC_FORMATS = ['cbz', 'cbr', 'cb7', 'cbt'];
/** Formats shown one page image at a time. */
export const PAGE_FORMATS = [...COMIC_FORMATS, 'djvu'];
export const DOCUMENT_FORMATS = ['fb2', 'docx', 'odt', 'rtf', 'md', 'html', 'chm'];
export const TEXT_FORMATS = ['mobi', 'prc', 'azw3', 'txt'];
export const FILTER_FORMATS = ['epub', 'pdf', 'mobi', 'azw3', 'txt', 'fb2', 'docx', 'odt', 'rtf', 'md', 'html', 'chm', ...PAGE_FORMATS];

/** Format of a file name, including the two-part name of zipped FB2. */
export function formatOfName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.fb2.zip') || lower.endsWith('.fbz')) return 'fb2';
  const ext = lower.split('.').pop() ?? '';
  const aliases: Record<string, string> = { prc: 'prc', azw: 'azw3', htm: 'html', xhtml: 'html', markdown: 'md', djv: 'djvu' };
  return aliases[ext] ?? ext;
}

export const isReadable = (format: string) =>
  format === 'epub' || format === 'pdf' || TEXT_FORMATS.includes(format) || DOCUMENT_FORMATS.includes(format) || PAGE_FORMATS.includes(format);
