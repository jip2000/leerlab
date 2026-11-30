/**
 * PDF → TEKST (of foto's)
 *
 * pdf.js (gratis, van Mozilla) haalt de stukjes tekst met hun plek op de pagina eruit.
 * Wij zetten die weer in regels. Kolommen herkennen we aan stukjes die op veel regels op
 * precies dezelfde plek beginnen (een tabel); anders wordt een grote ruimte een tab.
 * Staat er geen tekst in (een scan)? Dan maken we van elke pagina een foto voor Foto scannen.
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
const MAX_PHOTO_PAGES = 10;

/**
 * Plekken waar op de regels van één tabel een stukje tekst begint: de linkerkant van de
 * kolommen. Werkt per blok regels, want elke tabel kan andere kolombreedtes hebben.
 */
function columnStarts(lines: PdfItem[][], size: number): number[] {
  if (lines.length < 2) return [];
  const tol = Math.max(1.5, size * 0.2);
  const starts: { x: number; line: number }[] = [];
  lines.forEach((l, i) => l.forEach((it) => starts.push({ x: it.x, line: i })));
  starts.sort((a, b) => a.x - b.x);
  const clusters: { x: number; lines: Set<number> }[] = [];
  for (const s of starts) {
    const c = clusters[clusters.length - 1];
    if (c && s.x - c.x <= tol) c.lines.add(s.line);
    else clusters.push({ x: s.x, lines: new Set([s.line]) });
  }
  const need = Math.max(2, lines.length * 0.6);
  const cols = clusters.filter((c) => c.lines.size >= need).map((c) => c.x);
  return cols.length >= 2 ? cols : [];
}

/** Regels met kolommen → tekst met tabs; regels die niet in de kolommen passen gewoon als tekst. */
function splitColumns(line: PdfItem[], cols: number[], size: number): string {
  const tol = Math.max(1.5, size * 0.2);
  const cells: PdfItem[][] = cols.map(() => []);
  for (const it of line) {
    let c = 0;
    for (let i = 0; i < cols.length; i++) if (it.x >= cols[i]! - tol) c = i;
    cells[c]!.push(it);
  }
  return cells
    .map((c) => joinItems(c, size).replace(/\t/g, ' '))
    .join('\t')
    .replace(/\t+$/, '');
}

const fitsColumns = (line: PdfItem[], cols: number[], size: number) => {
  const tol = Math.max(1.5, size * 0.2);
  return line.length >= 2 && line.every((it) => it.x >= cols[0]! - tol) && line.filter((it) => cols.some((c) => Math.abs(c - it.x) <= tol)).length >= 2;
};

function joinItems(items: PdfItem[], size: number): string {
  let out = '';
  let end = -Infinity;
  for (const it of items) {
    const gap = it.x - end;
    if (out) out += gap > size * 1.5 ? '\t' : gap > size * 0.15 && !out.endsWith(' ') && !it.str.startsWith(' ') ? ' ' : '';
    out += it.str;
    end = it.x + it.width;
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

/**
 * Stukjes tekst van één pagina → regels, met tabs tussen de kolommen. `memory` onthoudt de
 * kolommen van de vorige pagina, voor een tabel die over twee pagina's doorloopt.
 */
export function itemsToText(items: PdfItem[], memory: { cols: number[] } = { cols: [] }): string {
  const parts = items.filter((i) => i.str.trim());
  if (parts.length === 0) return '';
  const size = median(parts.map((i) => i.height || 10)) || 10;
  const rows: { y: number; items: PdfItem[] }[] = [];
  for (const it of [...parts].sort((a, b) => b.y - a.y)) {
    const row = rows.find((l) => Math.abs(l.y - it.y) < size * 0.5);
    if (row) row.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  const lines = rows.map((r) => r.items.sort((a, b) => a.x - b.x));
  // Blokken van regels met minstens twee stukjes (een tabel); losse regels (titels) breken een blok.
  const out: string[] = [];
  let prevCols = memory.cols;
  for (let i = 0; i < lines.length; ) {
    if (lines[i]!.length < 2) {
      out.push(joinItems(lines[i]!, size));
      i++;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j]!.length >= 2) j++;
    const block = lines.slice(i, j);
    let cols = columnStarts(block, size);
    if (!cols.length && prevCols.length && block.every((l) => fitsColumns(l, prevCols, size))) cols = prevCols;
    for (const line of block) out.push(cols.length ? splitColumns(line, cols, size) : joinItems(line, size));
    if (cols.length) prevCols = cols;
    i = j;
  }
  memory.cols = prevCols;
  return out.filter((l) => l.trim()).join('\n');
}

function median(ns: number[]): number {
  const s = [...ns].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

async function loadPdf(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: bytes.slice() });
  try {
    return { task, doc: await task.promise };
  } catch (e) {
    if ((e as { name?: string }).name === 'PasswordException') throw new SpreadsheetError('Deze PDF is beveiligd met een wachtwoord.');
    throw new SpreadsheetError('Deze PDF is beschadigd.');
  }
}

export async function readPdfText(bytes: Uint8Array): Promise<string> {
  const { task, doc } = await loadPdf(bytes);
  const pages: string[] = [];
  const memory = { cols: [] as number[] };
  for (let p = 1; p <= Math.min(doc.numPages, MAX_PAGES); p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: PdfItem[] = [];
    for (const it of content.items) {
      if (!('str' in it)) continue;
      items.push({ str: it.str, x: it.transform[4] as number, y: it.transform[5] as number, width: it.width, height: it.height || Math.abs(it.transform[3] as number) });
    }
    pages.push(itemsToText(items, memory));
  }
  await task.destroy();
  return pages.join('\n');
}

/** Elke pagina als foto (voor een gescande PDF), zodat Foto scannen de woorden kan lezen. Alleen in de browser. */
export async function renderPdfPages(bytes: Uint8Array, baseName: string): Promise<File[]> {
  if (typeof document === 'undefined') return [];
  const { task, doc } = await loadPdf(bytes);
  const files: File[] = [];
  const count = Math.min(doc.numPages, MAX_PHOTO_PAGES);
  for (let p = 1; p <= count; p++) {
    const page = await doc.getPage(p);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 2000 / Math.max(base.width, base.height)) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (blob) files.push(new File([blob], count > 1 ? `${baseName} pagina ${p}.jpg` : `${baseName}.jpg`, { type: 'image/jpeg' }));
  }
  await task.destroy();
  return files;
}
