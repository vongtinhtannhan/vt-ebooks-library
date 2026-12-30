export type TextEncoding = 'auto' | 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1258' | 'windows-1252';

export function decodeBookText(bytes: Uint8Array, encoding: TextEncoding = 'auto'): { text: string; needsEncodingChoice: boolean } {
  const normalize = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\0/g, '').normalize('NFC');
  if (encoding !== 'auto') {
    return { text: normalize(new TextDecoder(encoding, { fatal: true }).decode(bytes)), needsEncodingChoice: false };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: normalize(new TextDecoder('utf-16le').decode(bytes.subarray(2))), needsEncodingChoice: false };
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: normalize(new TextDecoder('utf-16be').decode(bytes.subarray(2))), needsEncodingChoice: false };
  }
  try {
    return { text: normalize(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), needsEncodingChoice: false };
  } catch {
    // Legacy encodings are ambiguous. Require a choice instead of silently corrupting text.
    return { text: '', needsEncodingChoice: true };
  }
}
