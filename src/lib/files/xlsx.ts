/**
 * EXCEL LEZEN (.xlsx)
 *
 * Een .xlsx-bestand is een zip met XML-bestanden erin. We pakken alleen uit wat nodig is
 * (werkbladen, gedeelde teksten, namen van de werkbladen) en maken er per werkblad een
 * tabel van: rijen met tekstcellen. Opmaak, formules en plaatjes laten we weg.
 */
import { unzipSync } from 'fflate';

export interface Sheet {
  name: string;
  rows: string[][];
}

export type FileKind = 'xlsx' | 'xls' | 'zip' | 'text';

/** Grenzen, zodat een kapot of heel groot bestand de browser niet laat vastlopen. */
const MAX_FILE = 25 * 1024 * 1024;
const MAX_UNPACKED = 80 * 1024 * 1024;
const MAX_ROWS = 20000;
const MAX_COLS = 60;

export class SpreadsheetError extends Error {}

/** Kijkt naar de eerste bytes: is het een zip (xlsx/ods), een oud .xls, of gewone tekst? */
export function detectKind(bytes: Uint8Array): FileKind {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip';
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return 'xls';
  return 'text';
}

export function decodeXml(s: string): string {
  return s
    .replace(/_x([0-9a-fA-F]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n <= 0x10ffff ? String.fromCodePoint(n) : '';
      }
      return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e]!;
    });
}

function attr(attrs: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return m ? decodeXml(m[1]!) : undefined;
}

/** Alle tekst in <t>-stukjes, zonder de uitspraakhulp (<rPh>) die Japanse Excel toevoegt. */
function textOf(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const m of clean.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += m[1] ?? '';
  return decodeXml(out);
}

export function parseSharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => textOf(m[1] ?? ''));
}

/** "AB12" → 27 (kolom, vanaf 0). */
function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

export function parseSheet(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(rm[1]!, 'r'));
    const index = Number.isInteger(r) && r > 0 ? r - 1 : rows.length;
    if (index >= MAX_ROWS) break;
    const row: string[] = [];
    let next = 0;
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]!;
      const body = cm[2] ?? '';
      const ref = attr(attrs, 'r');
      const col = ref ? colIndex(ref) : next;
      next = col + 1;
      if (col < 0 || col >= MAX_COLS) continue;
      const type = attr(attrs, 't');
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = textOf(body);
      else if (type === 'b') value = v === '1' ? 'WAAR' : 'ONWAAR';
      else if (type === 'e') value = '';
      else value = v !== undefined ? decodeXml(v) : '';
      row[col] = value;
    }
    for (let i = 0; i < row.length; i++) row[i] ??= '';
    rows[index] = row;
  }
  for (let i = 0; i < rows.length; i++) rows[i] ??= [];
  return rows;
}

function resolveTarget(target: string): string {
  const t = target.replace(/^\/+/, '');
  return t.startsWith('xl/') ? t : `xl/${t.replace(/^\.\//, '')}`;
}

/** Leest alle werkbladen uit een .xlsx-bestand. */
export function readXlsx(bytes: Uint8Array): Sheet[] {
  if (bytes.length > MAX_FILE) throw new SpreadsheetError('Dit bestand is te groot (meer dan 25 MB).');
  let unpacked = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        const want = f.name === 'xl/workbook.xml' || f.name === 'xl/_rels/workbook.xml.rels' || f.name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(f.name);
        if (!want) return false;
        unpacked += f.originalSize;
        if (unpacked > MAX_UNPACKED) throw new SpreadsheetError('Dit bestand is te groot om te lezen.');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof SpreadsheetError) throw e;
    throw new SpreadsheetError('Dit bestand is beschadigd of geen Excel-bestand.');
  }
  const dec = new TextDecoder();
  const read = (p: string) => (files[p] ? dec.decode(files[p]) : undefined);
  const workbook = read('xl/workbook.xml');
  if (!workbook) throw new SpreadsheetError('Dit is geen Excel-bestand (.xlsx).');

  const shared = parseSharedStrings(read('xl/sharedStrings.xml') ?? '');
  const rels = new Map<string, string>();
  for (const m of (read('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const id = attr(m[1]!, 'Id');
    const target = attr(m[1]!, 'Target');
    if (id && target) rels.set(id, resolveTarget(target));
  }

  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const name = (attr(m[1]!, 'name') ?? `Blad ${sheets.length + 1}`).trim();
    const rid = attr(m[1]!, 'r:id');
    const path = (rid && rels.get(rid)) || `xl/worksheets/sheet${sheets.length + 1}.xml`;
    const xml = read(path);
    if (xml) sheets.push({ name, rows: parseSheet(xml, shared) });
  }
  if (sheets.length === 0) throw new SpreadsheetError('Er staan geen werkbladen in dit bestand.');
  return sheets;
}
