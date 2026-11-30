/**
 * OUD WORD (.doc) EN OUD POWERPOINT (.ppt), Office 97–2003
 *
 * Net als oud Excel een "map in een bestand". Bij Word staat de tekst in de stroom
 * "WordDocument", in stukjes die in een lijst (de "piece table") staan. Bij PowerPoint
 * zoeken we de tekstblokjes in de stroom "PowerPoint Document". Opmaak slaan we over.
 */
import { NoWordsError, presentationSheets } from './documents';
import { textToSheets } from './text';
import { readCompound } from './xls';
import { SpreadsheetError, type Sheet } from './xlsx';

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

function stream(bytes: Uint8Array, name: string): Uint8Array | null {
  const cf = readCompound(bytes);
  const e = cf.entries.find((x) => x.name === name);
  return e ? cf.stream(e) : null;
}

/** Velden ({PAGE}, hyperlinks): alleen het resultaat houden, niet de code ervan. */
function dropFieldCodes(text: string): string {
  let out = '';
  const stack: boolean[] = []; // true = we zitten in de code van een veld
  for (const ch of text) {
    if (ch === '\u0013') stack.push(true);
    else if (ch === '\u0014') {
      if (stack.length) stack[stack.length - 1] = false;
    } else if (ch === '\u0015') stack.pop();
    else if (!stack.includes(true)) out += ch;
  }
  return out;
}

/** Ruwe Word-tekst → gewone tekst. Cellen eindigen op teken 7; een rij eindigt op 7 7. */
export function wordText(raw: string): string {
  return dropFieldCodes(raw)
    .replace(/\u0007\r?\u0007/g, '\n')
    .replace(/\u0007/g, '\t')
    .replace(/[\r\u000b\u000c]/g, '\n')
    .replace(/\u001e/g, '-')
    .replace(/[\u0000-\u0006\u0008\u000e-\u001d\u001f]/g, '')
    .replace(/ /g, ' ');
}

export function readDoc(bytes: Uint8Array): Sheet[] {
  const doc = stream(bytes, 'WordDocument');
  if (!doc || doc.length < 0x1aa || u16(doc, 0) !== 0xa5ec) throw new SpreadsheetError('Dit Word-bestand is beschadigd.');
  const flags = u16(doc, 0x0a);
  if (flags & 0x0100) throw new SpreadsheetError('Dit bestand is beveiligd met een wachtwoord. Haal het wachtwoord eraf en probeer het opnieuw.');
  const table = stream(bytes, flags & 0x0200 ? '1Table' : '0Table');
  if (!table) throw new SpreadsheetError('Dit Word-bestand is beschadigd.');

  // De plek van de "piece table" staat in de kop van het bestand (FIB).
  const csw = u16(doc, 32);
  const lw = 34 + csw * 2;
  const cslw = u16(doc, lw);
  const ccpText = u32(doc, lw + 2 + 3 * 4);
  const fcLcb = lw + 2 + cslw * 4 + 2;
  const fcClx = u32(doc, fcLcb + 33 * 8);
  const lcbClx = u32(doc, fcLcb + 33 * 8 + 4);
  if (!lcbClx || fcClx + lcbClx > table.length) throw new SpreadsheetError('Dit Word-bestand is beschadigd.');

  let pos = fcClx;
  while (pos < fcClx + lcbClx && table[pos] === 0x01) pos += 3 + u16(table, pos + 1); // opmaak overslaan
  if (table[pos] !== 0x02) throw new SpreadsheetError('Dit Word-bestand is beschadigd.');
  const lcb = u32(table, pos + 1);
  const plc = pos + 5;
  const n = Math.floor((lcb - 4) / 12);
  const cp1252 = new TextDecoder('windows-1252');
  const utf16 = new TextDecoder('utf-16le');
  let raw = '';
  for (let i = 0; i < n && raw.length < ccpText; i++) {
    const start = u32(table, plc + i * 4);
    const end = u32(table, plc + (i + 1) * 4);
    const fc = u32(table, plc + (n + 1) * 4 + i * 8 + 2);
    const count = Math.max(0, end - start);
    if (fc & 0x40000000) {
      const at = (fc & 0x3fffffff) / 2;
      raw += cp1252.decode(doc.subarray(at, at + count));
    } else raw += utf16.decode(doc.subarray(fc, fc + count * 2));
  }
  const sheets = textToSheets(wordText(raw.slice(0, ccpText)), 'Tekst');
  return sheets;
}

/** Alle tekstblokjes uit een oud PowerPoint-bestand, in volgorde, zonder dubbele. */
export function readPpt(bytes: Uint8Array): Sheet[] {
  const ppt = stream(bytes, 'PowerPoint Document');
  if (!ppt) throw new SpreadsheetError('Dit PowerPoint-bestand is beschadigd.');
  const seen = new Set<string>();
  const parts: string[] = [];
  const utf16 = new TextDecoder('utf-16le');
  const latin1 = new TextDecoder('windows-1252');
  const walk = (from: number, to: number, depth: number) => {
    for (let o = from; o + 8 <= to; ) {
      const ver = u16(ppt, o) & 0xf;
      const type = u16(ppt, o + 2);
      const len = u32(ppt, o + 4);
      const body = o + 8;
      if (body + len > to) break;
      if (ver === 0xf && depth < 12) walk(body, body + len, depth + 1);
      else if (type === 0x0fa0 || type === 0x0fa8) {
        const text = (type === 0x0fa0 ? utf16 : latin1).decode(ppt.subarray(body, body + len));
        if (text.trim() && !seen.has(text)) {
          seen.add(text);
          parts.push(text);
        }
      }
      o = body + len;
    }
  };
  walk(0, ppt.length, 0);
  if (!parts.length) throw new NoWordsError('Er staan geen woordjes in deze presentatie.');
  return presentationSheets(parts.join('\n').replace(/[\r\u000b]/g, '\n'));
}
