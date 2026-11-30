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
  ['right', /^(translation|vertaling|betekenis|meaning|rechts|right|nl|antwoord|answer|definition|definitie|back|achterkant)\b/],
  ['example', /(voorbeeld|example|sentence|zin\b|phrase)/],
  ['group', /^(unit|hoofdstuk|chapter|les|lesson|thema|module|unite|kapitel|lektion|leccion|unidad|paragraaf|section)\b/],
  ['article', /^(lidwoord|article|artikel|genus|gender)\b/],
  ['extraForms', /^(extra vormen|vormen|forms|stamtijden)\b/],
  ['note', /^(notitie|note|notes|opmerking|uitleg)\b/],
];
const leftPattern = /^(links|left|woord|word|term|vocabulary|vocabulaire|wort|question|vraag|front|voorkant)\b/;

/** Is dit een kopje, zoals "Frans", "English", "Vertaling" of "Unit"? */
export function headerWord(cell: string): boolean {
  const h = norm(cell ?? '');
  return !!h && (!!languageFromHeader(h) || leftPattern.test(h) || patterns.some(([, p]) => p.test(h)));
}

function headerScore(row: string[]): number {
  return row.filter((c) => headerWord(c)).length;
}

/** Een kolom met alleen volgnummers ("1", "2.", "3)") is geen woordenkolom. */
const numberCell = /^\s*\d{1,5}\s*[.)]?\s*$/;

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
    // Geen kopjes: zelfde volgorde als onze eigen CSV. Een kolom met alleen volgnummers slaan we over.
    const order: Role[] = ['left', 'right', 'article', 'extraForms', 'example', 'note'];
    const numbers = (i: number) => {
      const vals = body.map((r) => (r[i] ?? '').trim()).filter(Boolean);
      return vals.length > 0 && vals.every((v) => numberCell.test(v));
    };
    columns.filter((c) => !numbers(c.index)).slice(0, order.length).forEach((c, i) => take(order[i]!, c.index));
  }
  if (langLeft && !langRight && mapping.right >= 0) langRight = langLeft === 'nl' ? undefined : 'nl';
  return { headerRow, columns, mapping, langLeft, langRight };
}

/**
 * Groepen (units/hoofdstukken) in volgorde van voorkomen. Woorden zonder unit krijgen
 * de groep "" (in beeld: "Zonder unit"), maar alleen als er ook echte units zijn.
 */
export function groupsOf(rows: string[][], headerRow: number, groupCol: number): string[] {
  if (groupCol < 0) return [];
  const seen = new Set<string>();
  for (const r of rows.slice(headerRow + 1)) {
    if (!r.some((c) => c.trim())) continue;
    seen.add((r[groupCol] ?? '').replace(/\s+/g, ' ').trim());
  }
  if (seen.size === 1 && seen.has('')) return [];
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

/**
 * Raadt de taal van een rijtje woorden aan lidwoorden, kleine woordjes en bijzondere letters.
 * Geeft niets terug als het niet duidelijk is.
 */
const hints: [LanguageCode, RegExp, RegExp | null][] = [
  ['nl', /^(de|het|een|en|van|je|zijn|ik|niet|met|op|te|voor|iets|iemand|worden|maken|gaan)$/, /(ij|oe|ui|aa|ee|oo|sch)/],
  ['en', /^(the|a|an|to|of|and|sth|sb|be|get|go|make|your|on|in|with|up|out)$/, /(th|w|sh|ing$|ly$)/],
  ['fr', /^(le|la|les|l|un|une|des|du|de|se|s|être|avoir|faire|et|en|au)$/, /[éèêàçùûôîœ]|(eau|oi|ou)$/],
  ['de', /^(der|die|das|ein|eine|den|dem|sich|und|zu|nicht|mit|sein|haben|machen)$/, /[äöüß]|(sch|ung$|keit$|lich$)/],
  ['es', /^(el|la|los|las|un|una|y|de|se|ser|estar|hacer)$/, /[ñ¿¡áíóú]|(ción$|dad$)/],
  ['it', /^(il|lo|la|i|gli|le|un|una|uno|e|di|essere|avere|fare)$/, /(zione$|gli|cch|zz)/],
  ['pt', /^(o|a|os|as|um|uma|e|de|ser|estar|fazer|não)$/, /[ãõç]|(ção$|ões$)/],
];

export function guessLanguage(values: string[]): LanguageCode | undefined {
  const sample = values.filter(Boolean).slice(0, 200);
  if (sample.length === 0) return undefined;
  const all = sample.join(' ');
  if (/[Ѐ-ӿ]/.test(all)) return 'ru';
  if (/[ἀ-῿]/.test(all)) return 'grc';
  if (/[Ͱ-Ͽ]/.test(all)) return 'el';
  const score = new Map<LanguageCode, number>();
  for (const v of sample) {
    for (const word of v.toLowerCase().split(/[\s'’()/,.;!?-]+/).filter(Boolean)) {
      for (const [lang, fn, chars] of hints) {
        let s = 0;
        if (fn.test(word)) s += 2;
        if (chars?.test(word)) s += 1;
        if (s) score.set(lang, (score.get(lang) ?? 0) + s);
      }
    }
  }
  const ranked = [...score].sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if (!best || best[1] < Math.max(3, sample.length * 0.3)) return undefined;
  if (second && second[1] > best[1] * 0.8) return undefined;
  return best[0];
}

/** Talen links en rechts: eerst uit de kopjes, anders geraden uit de woorden. */
export function guessLangs(rows: string[][], guess: TableGuess, mapping: Mapping): { left?: LanguageCode; right?: LanguageCode } {
  const col = (i: number) => (i < 0 ? [] : rows.slice(guess.headerRow + 1).map((r) => (r[i] ?? '').trim()));
  const left = guess.langLeft ?? guessLanguage(col(mapping.left));
  let right = guess.langRight ?? guessLanguage(col(mapping.right));
  if (left && !right && left !== 'nl') right = 'nl';
  return { left, right: right === left ? undefined : right };
}
