import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

/** Prints one element on its own, then removes it. Resolves when the print window closes. */
export async function printNode(node: ReactNode) {
  const host = document.getElementById('print-root')!;
  const root = createRoot(host);
  flushSync(() => root.render(node));
  await document.fonts.ready;
  await Promise.all([...host.querySelectorAll('img')].map((i) => (i.complete ? null : new Promise((ok) => { i.onload = ok; i.onerror = ok; }))));
  window.print();
  root.unmount();
}
