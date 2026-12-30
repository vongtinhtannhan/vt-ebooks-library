import { useEffect, useRef, useState } from 'react';
import { tauriClient } from '../../services/tauri-client';
import type { BookWithDetails } from '../../types';

export function useCoverUrl(coverId: string | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  const current = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    setUrl(null);
    if (coverId) {
      tauriClient.reader.readCover(coverId).then((bytes) => {
        if (!active) return;
        current.current = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }));
        setUrl(current.current);
      }).catch(() => {});
    }
    return () => {
      active = false;
      if (current.current) URL.revokeObjectURL(current.current);
      current.current = null;
    };
  }, [coverId]);
  return url;
}

export function primaryFileOf(book: BookWithDetails) {
  return book.files.find((file) => file.status === 'available' && ['epub', 'pdf'].includes(file.format.toLowerCase()))
    ?? book.files.find((file) => file.status === 'available');
}

/** Same book, same colour: tells cover-less books apart at a glance. */
export function coverHue(title: string) {
  let hash = 0;
  for (const char of title) hash = (hash * 31 + char.codePointAt(0)!) % 360;
  return hash;
}
