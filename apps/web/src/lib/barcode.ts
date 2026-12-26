import { useEffect, useState } from 'react';

type Kind = 'code128' | 'qrcode';
/** Draws a code as an SVG data URI. The library is loaded only when a code is shown. */
export async function codeUri(kind: Kind, text: string): Promise<string> {
  const lib = await import('./codes.ts');
  const svg = kind === 'qrcode' ? lib.qrcode({ bcid: 'qrcode', text, scale: 3 }, lib.drawingSVG()) : lib.code128({ bcid: 'code128', text, scale: 2, height: 12, includetext: false }, lib.drawingSVG());
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
export function useCode(kind: Kind, text: string) {
  const [uri, setUri] = useState('');
  useEffect(() => { let on = true; codeUri(kind, text).then((u) => { if (on) setUri(u); }, () => undefined); return () => { on = false; }; }, [kind, text]);
  return uri;
}
