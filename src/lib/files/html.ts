/**
 * WEBPAGINA (.html/.htm) → WERKBLADEN
 *
 * Voor opgeslagen webpagina's, "Opslaan als webpagina" uit Word en Google Docs, en
 * exports uit andere apps. Elke tabel wordt een werkblad (gelijke tabellen samen), de
 * rest van de tekst wordt regels. Werkt zonder browser, dus ook in de tests.
 */
import { documentSheets } from './documents';
import type { RawTable } from './tables';
import type { Sheet } from './xlsx';

const latin1 =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');

const named: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚',
  ldquo: '“', rdquo: '”', bdquo: '„', hellip: '…', bull: '•', euro: '€', oelig: 'œ', OElig: 'Œ', rarr: '→',
  larr: '←', harr: '↔', rArr: '⇒', hArr: '⇔', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '', lrm: '', rlm: '',
};
latin1.forEach((n, i) => (named[n] = String.fromCharCode(0xa0 + i)));

export function decodeHtml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (all, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return named[e] ?? named[e.toLowerCase()] ?? all;
  });
}

const block = 'p|div|li|h[1-6]|tr|dt|dd|blockquote|pre|section|article|header|footer|ul|ol|table|caption|figure|figcaption|main|nav|aside';

/** HTML → tekst met een regel per alinea, kopje of lijstje; cellen gescheiden door een tab. */
export function htmlToText(html: string): string {
  const text = html
    .replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(new RegExp(`</?(?:${block})\\b[^>]*>`, 'gi'), '\n')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]*>/g, '');
  return decodeHtml(text)
    .split('\n')
    .map((l) => l.replace(/[^\S\t]+/g, ' ').replace(/ ?\t ?/g, '\t').replace(/^\t+|\t+$/g, '').trim())
    .filter(Boolean)
    .join('\n');
}

const cellText = (html: string) => htmlToText(html).replace(/\s+/g, ' ').trim();

function tableRows(html: string): string[][] {
  const rows: string[][] = [];
  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/table>|$)/gi)) {
    const cells = [...tr[1]!.matchAll(/<t([dh])\b[^>]*>([\s\S]*?)(?=<t[dh]\b|<\/tr>|$)/gi)].map((c) => cellText(c[2]!.replace(/<\/t[dh]>[\s\S]*$/i, '')));
    if (cells.length) rows.push(cells);
  }
  return rows;
}

/** Tabellen op het hoogste niveau, met de laatste regel tekst ervoor als titel. */
function splitTables(html: string): { tables: RawTable[]; rest: string } {
  const tables: RawTable[] = [];
  let rest = '';
  let depth = 0;
  let start = 0;
  let last = 0;
  for (const m of html.matchAll(/<table\b[^>]*>|<\/table\s*>/gi)) {
    if (m[0][1] !== '/') {
      if (depth === 0) {
        const before = html.slice(last, m.index);
        rest += before;
        start = m.index;
        tables.push({ rows: [], title: htmlToText(before).split('\n').pop() ?? '' });
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0) {
        tables[tables.length - 1]!.rows = tableRows(html.slice(start, m.index + m[0].length).replace(/^<table\b[^>]*>/i, ''));
        last = m.index + m[0].length;
        rest += '\n';
      }
    }
  }
  rest += html.slice(last);
  return { tables, rest };
}

export function isHtml(text: string): boolean {
  const head = text.slice(0, 5000);
  return /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<!doctype html/i.test(head) || /<html[\s>]/i.test(head) || (/<(table|body|p|div)[\s>]/i.test(head) && /<\/(table|body|p|div)>/i.test(text));
}

export function htmlToSheets(html: string): Sheet[] {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|script|style|template|noscript|svg|xml)\b[\s\S]*?<\/\1\s*>/gi, '');
  const { tables, rest } = splitTables(body);
  return documentSheets(tables, htmlToText(rest), 'Tabel');
}
