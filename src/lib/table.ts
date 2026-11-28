/**
 * TABEL → WOORDEN
 *
 * Een werkblad of CSV heeft vaak eerst een paar rijen met een titel, dan een rij met
 * kopjes ("English", "Translation", "Unit"…) en daaronder de woorden. Hier zoeken we
 * die kopjes, raden we welke kolom wat is en maken we er woordparen van.
 */
import { languages, type LanguageCode } from '@/data/languages';
import type { WordInput } from '@/features/lists/repo';

export type Role = 'left' | 'right' | 'article' | 'extraForms' | 'example' | 'note' | 'group';
export type Mapping = Record<Role, number>; // -1 = niet gebruiken

export interface Column {
  index: number;
  /** Tekst van het kopje, of leeg als er geen kopjes zijn. */
  header: string;
  /** Wat je in een keuzelijst ziet: "Kolom A: English". */
  label: string;
}

export interface TableGuess {
  /** Rij met de kopjes (-1 = geen kopjes). */
  headerRow: number;
  columns: Column[];
  mapping: Mapping;
  langLeft?: LanguageCode;
  langRight?: LanguageCode;
}

/** Namen van talen in het Engels, naast de Nederlandse en eigen namen uit languages.ts. */
const englishNames: Partial<Record<LanguageCode, string[]>> = {
  nl: ['dutch'], en: ['english'], fr: ['french'], de: ['german'], es: ['spanish'], pt: ['portuguese'],
  it: ['italian'], la: ['latin'], grc: ['ancient greek'], sv: ['swedish'], da: ['danish'], no: ['norwegian'],
  pl: ['polish'], cs: ['czech'], fi: ['finnish'], el: ['greek'], ru: ['russian'], tr: ['turkish'], fy: ['frisian'],
};

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function languageFromHeader(header: string): LanguageCode | undefined {
  const h = norm(header);
  if (!h) return undefined;
  for (const l of languages) {
    const names = [l.name, l.nativeName, ...(englishNames[l.code] ?? [])].map(norm);
    if (names.includes(h)) return l.code;
  }
  return undefined;
}

const patterns: [Exclude<Role, 'left'>, RegExp][] = [
  ['right', /^(translation|vertaling|betekenis|meaning|rechts|right|nl|antwoord)\b/],
  ['example', /(voorbeeld|example|sentence|zin\b|phrase)/],
  ['group', /^(unit|hoofdstuk|chapter|les|lesson|thema|module|unite|kapitel|lektion|leccion|unidad|paragraaf|section)\b/],
  ['article', /^(lidwoord|article|artikel|genus|gender)\b/],
  ['extraForms', /^(extra vormen|vormen|forms|stamtijden)\b/],
  ['note', /^(notitie|note|notes|opmerking|uitleg)\b/],
];
const leftPattern = /^(links|left|woord|word|term|vocabulary|vocabulaire|wort)\b/;

function headerScore(row: string[]): number {
  let score = 0;
  for (const c of row) {
    const h = norm(c ?? '');
    if (!h) continue;
    if (languageFromHeader(h) || leftPattern.test(h) || patterns.some(([, p]) => p.test(h))) score++;
  }
  return score;
}

export function colName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const empty = (): Mapping => ({ left: -1, right: -1, article: -1, extraForms: -1, example: -1, note: -1, group: -1 });

/** Raadt waar de kopjes staan en welke kolom wat is. */
export function guessTable(rows: string[][]): TableGuess {
  let headerRow = -1;
  let best = 1; // minstens 2 herkende kopjes
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const s = headerScore(rows[r] ?? []);
    if (s > best) {
      best = s;
      headerRow = r;
    }
  }
  const width = Math.max(0, ...rows.map((r) => r.length));
  const body = rows.slice(headerRow + 1);
  // Alleen kolommen waar echt iets in staat.
  const used = Array.from({ length: width }, (_, i) => i).filter((i) => (headerRow >= 0 && (rows[headerRow]?.[i] ?? '').trim()) || body.some((r) => (r[i] ?? '').trim()));
  const columns: Column[] = used.map((i) => {
    const header = headerRow >= 0 ? (rows[headerRow]?.[i] ?? '').trim() : '';
    return { index: i, header, label: header ? `Kolom ${colName(i)}: ${header}` : `Kolom ${colName(i)}` };
  });

  const mapping = empty();
  let langLeft: LanguageCode | undefined;
  let langRight: LanguageCode | undefined;
  const taken = new Set<number>();
  const take = (role: Role, i: number) => {
    mapping[role] = i;
    taken.add(i);
  };

  if (headerRow >= 0) {
    for (const c of columns) {
      const h = norm(c.header);
      for (const [role, p] of patterns) if (mapping[role] < 0 && !taken.has(c.index) && p.test(h)) take(role, c.index);
    }
    for (const c of columns) {
      if (taken.has(c.index)) continue;
      const lang = languageFromHeader(c.header);
      if (mapping.left < 0 && (lang || leftPattern.test(norm(c.header)))) {
        take('left', c.index);
        langLeft = lang;
      } else if (mapping.right < 0 && lang) {
        take('right', c.index);
        langRight = lang;
      }
    }
    if (mapping.left < 0) {
      const first = columns.find((c) => !taken.has(c.index));
      if (first) take('left', first.index);
    }
  } else {
    // Geen kopjes: zelfde volgorde als onze eigen CSV.
    const order: Role[] = ['left', 'right', 'article', 'extraForms', 'example', 'note'];
    columns.slice(0, order.length).forEach((c, i) => take(order[i]!, c.index));
  }
  if (langLeft && !langRight && mapping.right >= 0) langRight = langLeft === 'nl' ? undefined : 'nl';
  return { headerRow, columns, mapping, langLeft, langRight };
}

/** Groepen (units/hoofdstukken) in volgorde van voorkomen. */
export function groupsOf(rows: string[][], headerRow: number, groupCol: number): string[] {
  if (groupCol < 0) return [];
  const seen = new Set<string>();
  for (const r of rows.slice(headerRow + 1)) {
    const g = (r[groupCol] ?? '').trim();
    if (g) seen.add(g);
  }
  return [...seen];
}

/** Maakt woordparen. Rijen zonder woord of vertaling worden overgeslagen. */
export function rowsToWords(rows: string[][], headerRow: number, mapping: Mapping, groups?: Set<string>): WordInput[] {
  const cell = (r: string[], role: Role) => (mapping[role] >= 0 ? (r[mapping[role]] ?? '').replace(/\s+/g, ' ').trim() : '');
  const out: WordInput[] = [];
  for (const r of rows.slice(headerRow + 1)) {
    if (groups && mapping.group >= 0 && !groups.has(cell(r, 'group'))) continue;
    const left = cell(r, 'left');
    const right = cell(r, 'right');
    if (!left || !right) continue;
    const w: WordInput = { left, right };
    for (const k of ['article', 'extraForms', 'example', 'note'] as const) {
      const v = cell(r, k);
      if (v) w[k] = v;
    }
    out.push(w);
  }
  return out;
}
