/**
 * WORD (.docx), OPENDOCUMENT (.odt/.ods) EN ANDERE ZIP-BESTANDEN
 *
 * Al deze bestanden zijn vanbinnen een zip met XML. Uit een document halen we:
 * - elke tabel als apart "werkblad", en
 * - de gewone tekst (regels als "maison = huis") als nog een werkblad.
 */
import { unzipSync } from 'fflate';
import { decodeXml, SpreadsheetError, type Sheet } from './xlsx';
import { linesToRows } from './text';

const MAX_UNPACKED = 80 * 1024 * 1024;
const MAX_REPEAT = 200; // lege herhaalde cellen/rijen in .ods niet eindeloos uitschrijven

export type ZipKind = 'xlsx' | 'docx' | 'ods' | 'odt' | 'pptx' | 'odp' | 'apple' | 'onbekend';

function unzip(bytes: Uint8Array, want: (name: string) => boolean): Record<string, Uint8Array> {
  let total = 0;
  try {
    return unzipSync(bytes, {
      filter: (f) => {
        if (!want(f.name)) return false;
        total += f.originalSize;
        if (total > MAX_UNPACKED) throw new SpreadsheetError('Dit bestand is te groot om te lezen.');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof SpreadsheetError) throw e;
    throw new SpreadsheetError('Dit bestand is beschadigd.');
  }
}

/** Welk soort zip is het? Kijkt naar de namen van de bestanden erin. */
export function zipKind(bytes: Uint8Array): ZipKind {
  const names: string[] = [];
  let mimetype = '';
  const files = unzip(bytes, (n) => {
    names.push(n);
    return n === 'mimetype';
  });
  if (files.mimetype) mimetype = new TextDecoder().decode(files.mimetype);
  if (names.includes('xl/workbook.xml')) return 'xlsx';
  if (names.includes('word/document.xml')) return 'docx';
  if (names.some((n) => n.startsWith('ppt/'))) return 'pptx';
  if (mimetype.includes('spreadsheet')) return 'ods';
  if (mimetype.includes('text')) return 'odt';
  if (mimetype.includes('presentation')) return 'odp';
  if (names.some((n) => /^(Index\/|index\.xml|Data\/|preview\.jpg|QuickLook\/)/.test(n))) return 'apple';
  return 'onbekend';
}

// ---------- Word (.docx) ----------

/** Tekst van één cel of alinea: alleen wat in <w:t> staat, plus tabs en enters. */
function runs(xml: string): string {
  let out = '';
  for (const m of xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:t\b[^>]*\/>|<w:tab\/>|<w:(?:br|cr)\b[^>]*\/>|<\/w:p>/g)) {
    if (m[1] !== undefined) out += decodeXml(m[1]);
    else if (m[0] === '<w:tab/>') out += '\t';
    else if (m[0] === '</w:p>') out += '\n';
    else if (!m[0].startsWith('<w:t')) out += '\n';
  }
  return out;
}

/** Zoekt tabellen op het hoogste niveau (tabellen in tabellen tellen mee als tekst). */
function splitTables(xml: string): { tables: string[]; rest: string } {
  const tables: string[] = [];
  let rest = '';
  let depth = 0;
  let start = 0;
  let last = 0;
  for (const m of xml.matchAll(/<w:tbl>|<w:tbl\s[^>]*>|<\/w:tbl>/g)) {
    if (!m[0].startsWith('</')) {
      if (depth === 0) {
        rest += xml.slice(last, m.index);
        start = m.index;
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0) {
        tables.push(xml.slice(start, m.index + m[0].length));
        last = m.index + m[0].length;
      }
    }
  }
  rest += xml.slice(last);
  return { tables, rest };
}

function wordTable(xml: string): string[][] {
  const inner = xml.replace(/^<w:tbl[^>]*>/, '').replace(/<\/w:tbl>$/, '');
  const rows: string[][] = [];
  for (const tr of inner.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)) {
    const cells = [...tr[1]!.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)].map((c) => runs(c[1]!).replace(/\s+/g, ' ').trim());
    rows.push(cells);
  }
  return rows;
}

/** Een tabel waarvan elke cel "woord = vertaling" bevat (bijv. 2 woordjes per rij) → losse regels. */
function tableAsLines(rows: string[][]): string {
  return rows.flat().join('\n');
}

function documentSheets(tables: string[][][], text: string, prefix: string): Sheet[] {
  const sheets: Sheet[] = [];
  tables.forEach((rows, i) => {
    const wide = rows.filter((r) => r.filter(Boolean).length >= 2).length;
    const name = tables.length > 1 ? `${prefix} ${i + 1}` : prefix;
    if (wide >= Math.max(1, rows.length * 0.5)) sheets.push({ name, rows });
    else sheets.push({ name, rows: linesToRows(tableAsLines(rows)) });
  });
  const lines = linesToRows(text);
  if (lines.length > 1) sheets.push({ name: 'Tekst', rows: lines });
  if (sheets.length === 0) throw new SpreadsheetError('Er staan geen woordjes in dit document.');
  return sheets;
}

export function readDocx(bytes: Uint8Array): Sheet[] {
  const files = unzip(bytes, (n) => n === 'word/document.xml');
  const xml = files['word/document.xml'] ? new TextDecoder().decode(files['word/document.xml']) : '';
  if (!xml) throw new SpreadsheetError('Dit Word-bestand is beschadigd.');
  const body = xml.replace(/<w:(?:del|instrText)\b[\s\S]*?<\/w:(?:del|instrText)>/g, '');
  const { tables, rest } = splitTables(body);
  return documentSheets(tables.map(wordTable), runs(rest), 'Tabel');
}

// ---------- OpenDocument (.ods/.odt) ----------

function odfText(xml: string): string {
  return decodeXml(
    xml
      .replace(/<text:s\b[^>]*?text:c="(\d+)"[^>]*\/>/g, (_, n: string) => ' '.repeat(Math.min(Number(n), 20)))
      .replace(/<text:s\b[^>]*\/>/g, ' ')
      .replace(/<text:tab\b[^>]*\/>/g, '\t')
      .replace(/<text:line-break\b[^>]*\/>/g, '\n')
      .replace(/<\/text:(?:p|h)>/g, '\n')
      .replace(/<office:annotation\b[\s\S]*?<\/office:annotation>/g, '')
      .replace(/<[^>]+>/g, ''),
  );
}

function odfTable(xml: string): string[][] {
  const rows: string[][] = [];
  for (const tr of xml.matchAll(/<table:table-row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:table-row>)/g)) {
    const row: string[] = [];
    for (const c of (tr[2] ?? '').matchAll(/<table:(?:covered-)?table-cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:(?:covered-)?table-cell>)/g)) {
      const rep = Math.min(Number(/table:number-columns-repeated="(\d+)"/.exec(c[1]!)?.[1] ?? 1), MAX_REPEAT);
      const value = odfText(c[2] ?? '').replace(/\s+/g, ' ').trim();
      for (let i = 0; i < rep; i++) row.push(value);
    }
    while (row.length && !row[row.length - 1]) row.pop();
    const rep = Math.min(Number(/table:number-rows-repeated="(\d+)"/.exec(tr[1]!)?.[1] ?? 1), row.length ? MAX_REPEAT : 1);
    for (let i = 0; i < rep; i++) rows.push(row);
  }
  while (rows.length && rows[rows.length - 1]!.length === 0) rows.pop();
  return rows;
}

function odfContent(bytes: Uint8Array): string {
  const files = unzip(bytes, (n) => n === 'content.xml');
  if (!files['content.xml']) throw new SpreadsheetError('Dit bestand is beschadigd.');
  return new TextDecoder().decode(files['content.xml']);
}

function odfTables(xml: string): { name: string; xml: string }[] {
  return [...xml.matchAll(/<table:table\b([^>]*)>([\s\S]*?)<\/table:table>/g)].map((m) => ({
    name: decodeXml(/table:name="([^"]*)"/.exec(m[1]!)?.[1] ?? ''),
    xml: m[2]!,
  }));
}

export function readOds(bytes: Uint8Array): Sheet[] {
  const sheets = odfTables(odfContent(bytes)).map((t, i) => ({ name: t.name.trim() || `Blad ${i + 1}`, rows: odfTable(t.xml) }));
  if (sheets.length === 0) throw new SpreadsheetError('Er staan geen werkbladen in dit bestand.');
  return sheets;
}

export function readOdt(bytes: Uint8Array): Sheet[] {
  const xml = odfContent(bytes);
  const tables = odfTables(xml);
  const rest = xml.replace(/<table:table\b[\s\S]*?<\/table:table>/g, '');
  return documentSheets(tables.map((t) => odfTable(t.xml)), odfText(rest), 'Tabel');
}
