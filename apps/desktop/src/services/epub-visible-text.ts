interface EpubTextContents {
  document: Document;
  window?: Window;
}

export interface EpubTextRendition {
  getRange: (cfi: string) => Range;
}

// The endpoints can belong to different documents in a two-page spread.
export function getVisibleEpubText(rendition: EpubTextRendition, startCfi: string, endCfi: string): string {
  const start = rendition.getRange(startCfi);
  const end = rendition.getRange(endCfi);
  if (!start || !end) return '';
  const firstDocument = start.startContainer.ownerDocument;
  const lastDocument = end.endContainer.ownerDocument;
  if (!firstDocument?.body || !lastDocument?.body) return '';
  const first = firstDocument.createRange();
  first.selectNodeContents(firstDocument.body);
  first.setStart(start.startContainer, start.startOffset);
  if (firstDocument === lastDocument) {
    first.setEnd(end.endContainer, end.endOffset);
    return first.toString().normalize('NFC').trim();
  }
  const last = lastDocument.createRange();
  last.selectNodeContents(lastDocument.body);
  last.setEnd(end.endContainer, end.endOffset);
  return `${first.toString()}\n${last.toString()}`.normalize('NFC').trim();
}

export function getSelectedEpubText(contents: EpubTextContents[]): string {
  for (const content of contents) {
    const selection = content.window?.getSelection()?.toString().trim();
    if (selection) return selection;
  }
  return '';
}
