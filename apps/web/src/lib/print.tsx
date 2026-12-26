import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

/** The shortest listed page that holds this receipt. Longer ones keep the default page and continue on the next. */
function lengthClass(el: HTMLElement): string[] { const probe = el.cloneNode(true) as HTMLElement; probe.classList.add('paper-measure'); document.body.append(probe); const mm = (probe.getBoundingClientRect().height / 96) * 25.4 + 4; probe.remove(); const h = Math.max(80, Math.ceil(mm / 20) * 20); return h <= 600 ? [`h${h}`] : []; }
/** Prints one element on its own, then removes it. Resolves when the print window closes. */
export async function printNode(node: ReactNode) {
  const host = document.getElementById('print-root')!;
  const root = createRoot(host);
  flushSync(() => root.render(node));
  await document.fonts.ready;
  await Promise.all([...host.querySelectorAll('img')].map((i) => (i.complete ? null : new Promise((ok) => { i.onload = ok; i.onerror = ok; }))));
  for (const el of host.querySelectorAll<HTMLElement>('.paper-58, .paper-80')) el.classList.add(...lengthClass(el));
  window.print();
  root.unmount();
}
