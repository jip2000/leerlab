/**
 * PDF → TEKST
 *
 * pdf.js (gratis, van Mozilla) haalt de stukjes tekst met hun plek op de pagina eruit.
 * Wij zetten die weer in regels; een grote ruimte tussen twee stukjes wordt een tab,
 * zodat kolommen ("house      huis") kolommen blijven.
 */
import { SpreadsheetError } from './xlsx';

export interface PdfItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const MAX_PAGES = 60;

/** Stukjes tekst van één pagina → regels, met tabs bij grote gaten. */
export function itemsToText(items: PdfItem[]): string {
  const parts = items.filter((i) => i.str.trim());
  if (parts.length === 0) return '';
  const size = median(parts.map((i) => i.height || 10)) || 10;
  const lines: { y: number; items: PdfItem[] }[] = [];
  for (const it of [...parts].sort((a, b) => b.y - a.y)) {
    const line = lines.find((l) => Math.abs(l.y - it.y) < size * 0.5);
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  return lines
    .map((l) => {
      const sorted = l.items.sort((a, b) => a.x - b.x);
      let out = '';
      let end = -Infinity;
      for (const it of sorted) {
        const gap = it.x - end;
        if (out) out += gap > size * 1.5 ? '\t' : gap > size * 0.15 && !out.endsWith(' ') && !it.str.startsWith(' ') ? ' ' : '';
        out += it.str;
        end = it.x + it.width;
      }
      return out.replace(/ {2,}/g, ' ').trim();
    })
    .join('\n');
}

function median(ns: number[]): number {
  const s = [...ns].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

export async function readPdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: bytes.slice() });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    if ((e as { name?: string }).name === 'PasswordException') throw new SpreadsheetError('Deze PDF is beveiligd met een wachtwoord.');
    throw new SpreadsheetError('Deze PDF is beschadigd.');
  }
  const pages: string[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, MAX_PAGES); p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: PdfItem[] = [];
    for (const it of content.items) {
      if (!('str' in it)) continue;
      items.push({ str: it.str, x: it.transform[4] as number, y: it.transform[5] as number, width: it.width, height: it.height || Math.abs(it.transform[3] as number) });
    }
    pages.push(itemsToText(items));
  }
  await task.destroy();
  return pages.join('\n');
}
