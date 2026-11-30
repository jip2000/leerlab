/**
 * TABELLEN OPSCHONEN EN SAMENVOEGEN
 *
 * Een document heeft vaak per hoofdstuk een eigen tabel met dezelfde kopjes, of één lange
 * lijst die over tien tabellen verdeeld is. Die voegen we samen tot één werkblad:
 * - tabellen met dezelfde kopjes (of zonder kopjes, even breed) achter elkaar worden één;
 * - een kopje als "Hoofdstuk 3" of "Unit 2" boven een tabel wordt een unit;
 * - herhaalde kopjesrijen ("Frans | Nederlands") verdwijnen.
 */
import { guessTable } from '@/lib/table';
import type { Sheet } from './xlsx';

/** Regels die een unit of hoofdstuk aankondigen, zoals "Unit 3" of "Hoofdstuk 2: eten". */
export const groupLine = /^(unit|hoofdstuk|chapter|les|lesson|thema|module|unité|unite|kapitel|lektion|lección|leccion|unidad|paragraaf|section|woordenlijst)\b.{0,40}$/i;

export const isGroupTitle = (text: string) => groupLine.test(text.trim());

export interface RawTable {
  rows: string[][];
  /** De regel tekst vlak boven de tabel (vaak een kopje). */
  title?: string;
}

const clean = (c: string) => (c ?? '').replace(/\s+/g, ' ').trim();
const rowKey = (r: string[]) => r.map((c) => clean(c).toLowerCase()).join('\u0001');
const pad = (r: string[], width: number) => Array.from({ length: width }, (_, i) => r[i] ?? '');

/**
 * Maakt een tabel netjes: titels boven de kopjes weg, herhaalde kopjes weg, en regels als
 * "Hoofdstuk 3" (één cel) worden een kolom "Hoofdstuk" voor de rijen eronder.
 */
export function tidyTable(rows: string[][]): string[][] {
  const g = guessTable(rows);
  const h = g.headerRow;
  const header = h >= 0 ? rows[h]! : null;
  const key = header ? rowKey(header) : '';
  const width = Math.max(0, ...rows.map((r) => r.length));
  const body: { row: string[]; group: string }[] = [];
  let group = '';
  rows.forEach((r, i) => {
    const filled = r.map(clean).filter(Boolean);
    if (filled.length === 0) return;
    if (filled.length === 1 && isGroupTitle(filled[0]!)) {
      group = filled[0]!.replace(/[:.]+$/, '');
      return;
    }
    if (i <= h) return; // titel boven de kopjes, of de kopjes zelf
    if (header && rowKey(r) === key) return; // kopjes nog een keer (volgende tabel)
    body.push({ row: r, group });
  });
  const hasGroups = body.some((b) => b.group) && g.mapping.group < 0;
  if (!hasGroups) return [...(header ? [header] : []), ...body.map((b) => b.row)];
  if (header) return [[...pad(header, width), 'Hoofdstuk'], ...body.map((b) => [...pad(b.row, width), b.group])];
  if (width === 2) return [['Woord', 'Vertaling', 'Hoofdstuk'], ...body.map((b) => [...pad(b.row, 2), b.group])];
  return body.map((b) => b.row);
}

/** Voegt tabellen met dezelfde opbouw samen. Elke groep wordt één werkblad. */
export function mergeTables(tables: RawTable[], prefix = 'Tabel'): Sheet[] {
  const blocks: { key: string; rows: string[][] }[] = [];
  for (const t of tables) {
    const rows = t.rows.filter((r) => r.some((c) => clean(c)));
    if (rows.length === 0) continue;
    const g = guessTable(rows);
    const key = g.headerRow >= 0 ? `kopjes:${rowKey(rows[g.headerRow]!)}` : `breed:${Math.max(...rows.map((r) => r.length))}`;
    const marker = t.title && isGroupTitle(t.title) ? [[clean(t.title)]] : [];
    const last = blocks[blocks.length - 1];
    if (last && last.key === key) last.rows.push(...marker, ...rows);
    else blocks.push({ key, rows: [...marker, ...rows] });
  }
  return blocks.map((b, i) => ({ name: blocks.length > 1 ? `${prefix} ${i + 1}` : prefix, rows: tidyTable(b.rows) }));
}
