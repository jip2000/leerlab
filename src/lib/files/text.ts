/**
 * TEKST → TABEL
 *
 * Voor CSV, TXT, en de tekst uit Word en PDF. Twee soorten:
 * - een echte tabel (kolommen gescheiden door tab, ";" of ","), of
 * - losse regels zoals "la maison = het huis" of "house – huis".
 * Kopjes als "Unit 3" of "Hoofdstuk 2" op een eigen regel onthouden we als groep.
 */
import { detectDelimiter, parseCsvCells } from '@/lib/csv';
import { detectSeparator, parsePasted } from '@/lib/parse';

/** UTF-8, UTF-16 of (oude Windows/Excel) Windows-1252: zo kloppen é, ü en ç altijd. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Ziet het eruit als leesbare tekst (en niet als een kapot of onbekend bestand)? */
export function looksLikeText(text: string): boolean {
  const sample = text.slice(0, 4000);
  if (!sample.trim()) return false;
  const bad = (sample.match(/[\u0000-\u0008\u000E-\u001F�]/g) ?? []).length;
  return bad / sample.length < 0.02;
}

const groupLine = /^(unit|hoofdstuk|chapter|les|lesson|thema|module|unité|unite|kapitel|lektion|lección|leccion|unidad|paragraaf|section|woordenlijst)\b.{0,40}$/i;
const bullet = /^\s*(?:\d{1,3}[.)]|[•·▪◦*●○■-])\s+/;

export const LINE_HEADER = ['Woord', 'Vertaling', 'Hoofdstuk'];

/** Losse regels → tabel met kopjes Woord / Vertaling / Hoofdstuk. */
export function linesToRows(text: string): string[][] {
  const lines = text.split(/\r?\n/).map((l) => l.replace(bullet, '').trim()).filter(Boolean);
  const sep = detectSeparator(lines.join('\n'));
  const rows: string[][] = [LINE_HEADER];
  let group = '';
  for (const line of lines) {
    const pair = sep ? parsePasted(line, sep).pairs[0] : undefined;
    if (pair) rows.push([pair.left, pair.right, group]);
    else if (groupLine.test(line)) group = line.replace(/[:.]+$/, '');
  }
  return rows;
}

/** Is dit een echte tabel met kolommen? Dan geven we de cellen terug. */
function asTable(text: string): string[][] | null {
  const delim = detectDelimiter(text);
  const cells = parseCsvCells(text, delim);
  if (cells.length < 2) return null;
  const multi = cells.filter((r) => r.filter((c) => c.trim()).length >= 2).length;
  if (multi / cells.length < 0.5) return null;
  // Komma's komen ook in gewone zinnen voor ("zak, tas"). Alleen als tabel zien als
  // er geen duidelijk ander scheidingsteken ("=" of "-") in de regels staat.
  if (delim === ',') {
    const sep = detectSeparator(text);
    if (sep && sep !== ';' && parsePasted(text, sep).pairs.length >= cells.length * 0.6) return null;
  }
  return cells;
}

export function textToRows(text: string): string[][] {
  return asTable(text) ?? linesToRows(text);
}
