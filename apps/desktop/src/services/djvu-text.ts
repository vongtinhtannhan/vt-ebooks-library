/** A node of the DjVu text tree; coordinates count from the bottom-left of the page. */
export interface DjvuZone {
  x: number;
  y: number;
  width: number;
  height: number;
  textStart: number;
  textLength: number;
  children?: DjvuZone[];
}

export interface DjvuWord {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Lines of words, placed from the top-left, to lay over the page image. */
export function djvuTextLines(page: DjvuZone, utf8: Uint8Array, pageHeight: number): DjvuWord[][] {
  const decoder = new TextDecoder();
  const lines: DjvuWord[][] = [];
  const word = (zone: DjvuZone): DjvuWord => ({
    text: decoder.decode(utf8.subarray(zone.textStart, zone.textStart + zone.textLength)).replace(/[\u0000-\u001f\s]+/g, ' ').trim(),
    x: zone.x,
    y: pageHeight - zone.y - zone.height,
    width: zone.width,
    height: zone.height,
  });
  const visit = (zone: DjvuZone, depth: number) => {
    if (depth > 20) return;
    const children = zone.children ?? [];
    if (children.length && children.some((child) => child.children?.length)) {
      children.forEach((child) => visit(child, depth + 1));
      return;
    }
    const words: DjvuWord[] = [];
    for (const item of (children.length ? children : [zone]).map(word)) {
      if (!item.text) continue;
      // Some files give every word the box of its whole line.
      const last = words[words.length - 1];
      if (last && last.x === item.x && last.y === item.y && last.width === item.width && last.height === item.height) {
        last.text += ` ${item.text}`;
      } else {
        words.push(item);
      }
    }
    if (words.length) lines.push(words);
  };
  visit(page, 0);
  return lines;
}
