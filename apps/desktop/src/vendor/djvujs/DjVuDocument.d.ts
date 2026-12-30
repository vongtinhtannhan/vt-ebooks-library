export interface DjVuPage {
  getImageData(rotate?: boolean): ImageData;
  getText(): string;
  getPageTextZone(): import('../../services/djvu-text').DjvuZone | null;
  text?: { utf8array: Uint8Array };
  info: { flags: number; width: number; height: number };
}
export default class DjVuDocument {
  constructor(buffer: ArrayBuffer);
  getPagesQuantity(): number;
  getPage(number: number): Promise<DjVuPage>;
}
