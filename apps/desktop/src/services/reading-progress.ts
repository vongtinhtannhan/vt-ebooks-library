/**
 * Percent for chapter-based readers. A last chapter that cannot scroll is
 * already fully visible, so the book is finished.
 */
export function chapterPercent(chapter: number, scrollRatio: number, chapters: number, canScroll: boolean): number {
  if (chapters <= 0) return 0;
  if (chapter >= chapters - 1 && !canScroll) return 100;
  return Math.min(100, Math.round(((chapter + scrollRatio) / chapters) * 100));
}

/** epub.js reports the start of the visible page, which never reaches 100%. */
export function epubPercent(fraction: number, atEnd: boolean): number {
  return atEnd ? 100 : Math.max(0, Math.min(100, Math.round(fraction * 100)));
}

/** Case-insensitive match that ignores composed/decomposed Unicode differences. */
export function includesText(text: string, query: string): boolean {
  const normalize = (value: string) => value.normalize('NFC').toLocaleLowerCase('vi');
  return normalize(text).includes(normalize(query));
}
