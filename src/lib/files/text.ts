/**
 * TEKST → TABEL
 *
 * Voor CSV, TXT, Markdown en de tekst uit Word, RTF, PowerPoint en PDF. Soorten:
 * - een echte tabel (kolommen gescheiden door tab, ";" of ","),
 * - Markdown-tabellen ("| le chien | de hond |"), of
 * - losse regels zoals "la maison = het huis", "house – huis" of "chat → kat".
 * Kopjes als "Unit 3" of "Hoofdstuk 2" op een eigen regel onthouden we als groep.
 */
import { parseCsvCells } from '@/lib/csv';
import { detectSeparator, parsePasted, splitOnce, type Pair, type Separator } from '@/lib/parse';
import { headerWord } from '@/lib/table';
import { isGroupTitle, mergeTables, tidyTable, type RawTable } from './tables';
import type { Sheet } from './xlsx';

/** Is dit UTF-16 zonder BOM (zoals "Unicode" in Kladblok)? Dan staat er om de byte een 0. */
function utf16Without(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const n = Math.min(bytes.length - (bytes.length % 2), 4000);
  if (n < 4) return null;
  let even = 0;
  let odd = 0;
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) even++;
    if (bytes[i + 1] === 0) odd++;
  }
  const half = n / 2;
  if (odd > half * 0.3 && even < half * 0.05) return 'utf-16le';
  if (even > half * 0.3 && odd < half * 0.05) return 'utf-16be';
  return null;
}

/** UTF-8, UTF-16 (ook zonder BOM) of (oude Windows/Excel) Windows-1252: zo kloppen é, ü en ç altijd. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const utf16 = utf16Without(bytes);
  if (utf16) return new TextDecoder(utf16).decode(bytes);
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

const bullet = /^\s*(?:\d{1,3}[.)]|[•·▪◦*●○■-])\s+/;

/** Opsommingstekens, Markdown-koppen (#), citaten (>) en vet/schuin (** of __) weg. */
function cleanLine(line: string): string {
  return line
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/^\s*>\s+/, '')
    .replace(bullet, '')
    .replace(/\*\*|__/g, '')
    .trim();
}

// Als een regel niet splitst met het meest gebruikte teken, proberen we deze nog
// (een dubbele punt niet: die staat ook in gewone zinnen, zoals "Let op: ...").
const fallbacks: Separator[] = ['tab', 'pijl', '=', '-', ';'];

function splitAny(line: string, main: Separator | null): Pair | null {
  for (const s of fallbacks) {
    if (s === main) continue;
    const pair = splitOnce(line, s);
    if (pair) return pair;
  }
  return null;
}

export const LINE_HEADER = ['Woord', 'Vertaling', 'Hoofdstuk'];

/** Losse regels → tabel met kopjes Woord / Vertaling / Hoofdstuk. */
export function linesToRows(text: string): string[][] {
  const lines = text.split(/\r?\n/).map(cleanLine).filter(Boolean);
  const sep = detectSeparator(lines.join('\n'));
  const rows: string[][] = [LINE_HEADER];
  let group = '';
  for (const line of lines) {
    const main = sep ? splitOnce(line, sep) : null;
    if (!main && isGroupTitle(line)) {
      group = line.replace(/[:.]+$/, '');
      continue;
    }
    const pair = main ?? splitAny(line, sep);
    if (!pair) continue;
    // "Frans – Nederlands" of "English = Dutch" is een kopjesregel, geen woordpaar.
    if (headerWord(pair.left) && headerWord(pair.right)) continue;
    rows.push([pair.left, pair.right, group]);
  }
  return rows;
}

/** Welk teken scheidt de kolommen? Kijkt naar alle regels, niet alleen de eerste (vaak een titel). */
function tableDelimiter(text: string): string | null {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 200);
  if (lines.length < 2) return null;
  let best: string | null = null;
  let bestCount = 0;
  for (const d of ['\t', ';', ',']) {
    const count = lines.filter((l) => l.includes(d)).length;
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return bestCount >= Math.max(2, lines.length * 0.5) ? best : null;
}

/** Is dit een echte tabel met kolommen? Dan geven we de cellen terug. */
function asTable(text: string): string[][] | null {
  const delim = tableDelimiter(text);
  if (!delim) return null;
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
  return tidyTable(cells);
}

export function textToRows(text: string): string[][] {
  return asTable(text) ?? linesToRows(text);
}

const mdRow = /^\s*\|.*\|\s*$/;
const mdDivider = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function mdCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, '|').replace(/\*\*|__|`/g, '').trim());
}

/** Markdown-tabellen ("| a | b |") met de regel erboven als titel; de rest blijft tekst. */
export function markdownTables(text: string): { tables: RawTable[]; rest: string } | null {
  const lines = text.split(/\r?\n/);
  const tables: RawTable[] = [];
  const rest: string[] = [];
  let lastText = '';
  for (let i = 0; i < lines.length; ) {
    if (mdRow.test(lines[i]!) && i + 1 < lines.length && (mdRow.test(lines[i + 1]!) || mdDivider.test(lines[i + 1]!))) {
      const rows: string[][] = [];
      while (i < lines.length && (mdRow.test(lines[i]!) || mdDivider.test(lines[i]!))) {
        if (!mdDivider.test(lines[i]!)) rows.push(mdCells(lines[i]!));
        i++;
      }
      tables.push({ rows, title: lastText });
      lastText = '';
      continue;
    }
    const line = lines[i]!;
    if (line.trim()) lastText = cleanLine(line);
    rest.push(line);
    i++;
  }
  return tables.length ? { tables, rest: rest.join('\n') } : null;
}

/** Tekst → werkbladen: Markdown-tabellen apart, anders één werkblad. */
export function textToSheets(text: string, name = 'Tekst'): Sheet[] {
  const md = markdownTables(text);
  if (md) {
    const sheets = mergeTables(md.tables, 'Tabel');
    const rest = linesToRows(md.rest);
    if (rest.length > 1) sheets.push({ name: 'Tekst', rows: rest });
    if (sheets.length) return sheets;
  }
  return [{ name, rows: textToRows(text) }];
}
