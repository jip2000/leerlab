/**
 * OUD EXCEL (.xls, Excel 97–2003) EN ANDERE OUDE OFFICE-BESTANDEN
 *
 * Deze bestanden zijn een "map in een bestand" (Compound File). Daarin staat bij Excel
 * een stroom "Workbook" met records: namen van werkbladen, een lijst met teksten (SST)
 * en de cellen. We lezen alleen tekst en getallen.
 */
import { SpreadsheetError, type Sheet } from './xlsx';

const END = 0xfffffffa; // alles hierboven = einde/vrij
const MAX_ROWS = 20000;
const MAX_COLS = 60;

interface Entry {
  name: string;
  type: number;
  start: number;
  size: number;
}

/** Leest de "map in een bestand" en geeft de stromen terug. */
export function readCompound(bytes: Uint8Array): { entries: Entry[]; stream: (e: Entry) => Uint8Array } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 512 || v.getUint32(0, true) !== 0xe011cfd0) throw new SpreadsheetError('Dit bestand is beschadigd.');
  const shift = v.getUint16(0x1e, true);
  if (shift !== 9 && shift !== 12) throw new SpreadsheetError('Dit bestand is beschadigd.');
  const size = 1 << shift;
  const miniSize = 1 << v.getUint16(0x20, true);
  const cutoff = v.getUint32(0x38, true);
  const sectors = Math.floor((bytes.length - size) / size);
  const sector = (i: number) => {
    if (i >= sectors) throw new SpreadsheetError('Dit bestand is beschadigd.');
    return bytes.subarray((i + 1) * size, (i + 2) * size);
  };
  const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

  // Welke sectoren vormen de FAT (de inhoudsopgave)?
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = v.getUint32(0x4c + i * 4, true);
    if (s < END) fatSectors.push(s);
  }
  let difat = v.getUint32(0x44, true);
  for (let guard = 0; difat < END && guard < sectors; guard++) {
    const b = sector(difat);
    for (let i = 0; i < size / 4 - 1; i++) {
      const s = u32(b, i * 4);
      if (s < END) fatSectors.push(s);
    }
    difat = u32(b, size - 4);
  }
  const fat: number[] = [];
  for (const s of fatSectors) {
    const b = sector(s);
    for (let i = 0; i < size / 4; i++) fat.push(u32(b, i * 4));
  }
  const chain = (start: number, table: number[]) => {
    const out: number[] = [];
    for (let s = start; s < END && out.length <= table.length; s = table[s] ?? END) out.push(s);
    return out;
  };
  const join = (start: number) => {
    const parts = chain(start, fat).map(sector);
    const out = new Uint8Array(parts.length * size);
    parts.forEach((p, i) => out.set(p, i * size));
    return out;
  };

  const dir = join(v.getUint32(0x30, true));
  const entries: Entry[] = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const len = Math.min(dir[o + 0x40]! | (dir[o + 0x41]! << 8), 64);
    const name = new TextDecoder('utf-16le').decode(dir.subarray(o, o + Math.max(0, len - 2)));
    entries.push({ name, type: dir[o + 0x42]!, start: u32(dir, o + 0x74), size: u32(dir, o + 0x78) });
  }
  const root = entries[0];
  let mini: Uint8Array | null = null;
  let miniFat: number[] | null = null;

  const stream = (e: Entry): Uint8Array => {
    if (e.size >= cutoff || !root) return join(e.start).subarray(0, e.size);
    mini ??= join(root.start);
    if (!miniFat) {
      const mf = join(v.getUint32(0x3c, true));
      miniFat = [];
      for (let i = 0; i + 4 <= mf.length; i++) if (i % 4 === 0) miniFat.push(u32(mf, i));
    }
    const parts = chain(e.start, miniFat);
    const out = new Uint8Array(parts.length * miniSize);
    parts.forEach((p, i) => out.set(mini!.subarray(p * miniSize, (p + 1) * miniSize), i * miniSize));
    return out.subarray(0, e.size);
  };
  return { entries, stream };
}

/** Wat voor oud Office-bestand is dit? */
export function compoundKind(bytes: Uint8Array): 'xls' | 'doc' | 'ppt' | 'beveiligd' | 'onbekend' {
  const names = readCompound(bytes).entries.map((e) => e.name);
  if (names.includes('EncryptedPackage')) return 'beveiligd';
  if (names.includes('Workbook') || names.includes('Book')) return 'xls';
  if (names.includes('WordDocument')) return 'doc';
  if (names.includes('PowerPoint Document')) return 'ppt';
  return 'onbekend';
}

function rk(value: number): number {
  let n: number;
  if (value & 2) n = value >> 2;
  else {
    const buf = new DataView(new ArrayBuffer(8));
    buf.setUint32(4, value & 0xfffffffc, true);
    n = buf.getFloat64(0, true);
  }
  return value & 1 ? n / 100 : n;
}

const num = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1e10) / 1e10));

export function readXls(bytes: Uint8Array): Sheet[] {
  const cf = readCompound(bytes);
  const entry = cf.entries.find((e) => e.name === 'Workbook' && e.type === 2);
  if (!entry) {
    if (cf.entries.some((e) => e.name === 'Book')) throw new SpreadsheetError('Dit is een heel oud Excel-bestand. Open het in Excel en kies Opslaan als → Excel-werkmap (.xlsx).');
    throw new SpreadsheetError('Dit is geen Excel-bestand.');
  }
  const wb = cf.stream(entry);
  const dv = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);

  // Alle records op een rij: [type, begin van de data, lengte].
  const records = (from: number, untilEof: boolean) => {
    const out: [number, number, number][] = [];
    for (let o = from; o + 4 <= wb.length; ) {
      const type = dv.getUint16(o, true);
      const len = dv.getUint16(o + 2, true);
      if (o + 4 + len > wb.length) break;
      out.push([type, o + 4, len]);
      o += 4 + len;
      if (untilEof && type === 0x000a) break;
    }
    return out;
  };

  /** Leest tekens; bij een CONTINUE-record begint een nieuw stuk met een eigen vlag-byte. */
  class Reader {
    seg = 0;
    pos: number;
    constructor(private segs: [number, number][], start = 0) {
      this.pos = segs[0] ? segs[0][0] + start : 0;
    }
    private end() {
      return this.segs[this.seg] ? this.segs[this.seg]![0] + this.segs[this.seg]![1] : 0;
    }
    private next() {
      this.seg++;
      if (!this.segs[this.seg]) throw new SpreadsheetError('Dit Excel-bestand is beschadigd.');
      this.pos = this.segs[this.seg]![0];
    }
    byte(): number {
      if (this.pos >= this.end()) this.next();
      return wb[this.pos++]!;
    }
    u16() {
      return this.byte() | (this.byte() << 8);
    }
    u32() {
      return (this.u16() | (this.u16() << 16)) >>> 0;
    }
    skip(n: number) {
      for (let i = 0; i < n; i++) this.byte();
    }
    chars(count: number, wide: boolean): string {
      let s = '';
      let w = wide;
      for (let i = 0; i < count; i++) {
        if (this.pos >= this.end()) {
          this.next();
          w = (this.byte() & 1) === 1;
        }
        s += String.fromCharCode(w ? this.byte() | (this.byte() << 8) : this.byte());
      }
      return s;
    }
    /** Lange tekst (XLUnicodeRichExtendedString). */
    richString(): string {
      const cch = this.u16();
      const flags = this.byte();
      const runs = flags & 8 ? this.u16() : 0;
      const ext = flags & 4 ? this.u32() : 0;
      const s = this.chars(cch, (flags & 1) === 1);
      this.skip(runs * 4 + ext);
      return s;
    }
  }

  const globals = records(0, true);
  if (globals.some(([t]) => t === 0x002f)) throw new SpreadsheetError('Dit bestand is beveiligd met een wachtwoord. Haal het wachtwoord eraf en probeer het opnieuw.');

  const sheetsInfo: { name: string; pos: number }[] = [];
  let shared: string[] = [];
  for (let i = 0; i < globals.length; i++) {
    const [type, start, len] = globals[i]!;
    if (type === 0x0085 && len >= 8) {
      const pos = dv.getUint32(start, true);
      const kind = wb[start + 5];
      const cch = wb[start + 6]!;
      const wide = (wb[start + 7]! & 1) === 1;
      const name = new Reader([[start + 8, len - 8]]).chars(cch, wide);
      if (kind === 0) sheetsInfo.push({ name, pos });
    } else if (type === 0x00fc) {
      const segs: [number, number][] = [[start, len]];
      for (let j = i + 1; globals[j]?.[0] === 0x003c; j++) segs.push([globals[j]![1], globals[j]![2]]);
      const r = new Reader(segs);
      r.skip(4);
      const unique = Math.min(r.u32(), 1_000_000);
      shared = [];
      try {
        for (let k = 0; k < unique; k++) shared.push(r.richString());
      } catch {
        // Kapotte tekstlijst: gebruik wat we hebben.
      }
    }
  }

  const sheets: Sheet[] = [];
  for (const info of sheetsInfo) {
    const rows: string[][] = [];
    const set = (row: number, col: number, value: string) => {
      if (row >= MAX_ROWS || col >= MAX_COLS) return;
      (rows[row] ??= [])[col] = value;
    };
    let formulaCell: [number, number] | null = null;
    for (const [type, start, len] of records(info.pos, true).slice(1)) {
      if (type === 0x000a) break;
      if (len < 6 && type !== 0x0207) continue;
      const row = dv.getUint16(start, true);
      const col = dv.getUint16(start + 2, true);
      try {
        if (type === 0x00fd && len >= 10) set(row, col, shared[dv.getUint32(start + 6, true)] ?? '');
        else if (type === 0x0204) {
          const r = new Reader([[start + 6, len - 6]]);
          const cch = r.u16();
          set(row, col, r.chars(cch, (r.byte() & 1) === 1));
        } else if (type === 0x0203 && len >= 14) set(row, col, num(dv.getFloat64(start + 6, true)));
        else if (type === 0x027e && len >= 10) set(row, col, num(rk(dv.getInt32(start + 6, true))));
        else if (type === 0x00bd) {
          const last = dv.getUint16(start + len - 2, true);
          for (let c = col, o = start + 4; c <= last && o + 6 <= start + len - 2; c++, o += 6) set(row, c, num(rk(dv.getInt32(o + 2, true))));
        } else if (type === 0x0006 && len >= 14) {
          formulaCell = null;
          const kind = wb[start + 6];
          if (dv.getUint16(start + 12, true) === 0xffff) {
            if (kind === 0) formulaCell = [row, col];
            else if (kind === 1) set(row, col, wb[start + 8] ? 'WAAR' : 'ONWAAR');
          } else set(row, col, num(dv.getFloat64(start + 6, true)));
        } else if (type === 0x0207 && formulaCell) {
          const r = new Reader([[start, len]]);
          const cch = r.u16();
          set(formulaCell[0], formulaCell[1], r.chars(cch, (r.byte() & 1) === 1));
          formulaCell = null;
        } else if (type === 0x0205 && len >= 8 && wb[start + 7] === 0) set(row, col, wb[start + 6] ? 'WAAR' : 'ONWAAR');
      } catch {
        // Eén kapotte cel: overslaan.
      }
    }
    for (let i = 0; i < rows.length; i++) {
      const r = (rows[i] ??= []);
      for (let j = 0; j < r.length; j++) r[j] ??= '';
    }
    sheets.push({ name: info.name.trim() || `Blad ${sheets.length + 1}`, rows });
  }
  if (sheets.length === 0) throw new SpreadsheetError('Er staan geen werkbladen in dit bestand.');
  return sheets;
}
