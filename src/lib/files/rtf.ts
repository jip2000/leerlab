/**
 * RTF → TEKST
 *
 * RTF is tekst met opmaakcodes ("\b vet", "\par" voor een nieuwe alinea). We houden alleen
 * de tekst over. Tabellen worden regels met tabs, zodat de kolommen kolommen blijven.
 */

// Groepen die geen gewone tekst zijn (lettertypes, kleuren, plaatjes, kop- en voettekst…).
const skipGroups = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'headerl', 'headerr', 'headerf',
  'footer', 'footerl', 'footerr', 'footerf', 'footnote', 'annotation', 'themedata', 'colorschememapping',
  'latentstyles', 'datastore', 'xmlnstbl', 'listtable', 'listoverridetable', 'rsidtbl', 'generator',
  'mmathPr', 'fldinst', 'shppict', 'nonshppict', 'bkmkstart', 'bkmkend', 'pgdsctbl', 'revtbl', 'filetbl',
]);

const symbols: Record<string, string> = {
  par: '\n', line: '\n', sect: '\n', page: '\n', row: '\n', tab: '\t', cell: '\t', nestcell: '\t',
  emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', emspace: ' ', enspace: ' ',
};

export function rtfToText(rtf: string): string {
  let out = '';
  const stack: { skip: boolean; uc: number }[] = [];
  let skip = false;
  let uc = 1;
  let ucSkip = 0; // tekens om over te slaan na \uN (de vervangtekens voor oude programma's)
  let decoder = new TextDecoder('windows-1252');
  const emit = (s: string) => {
    if (skip) return;
    if (ucSkip > 0) {
      ucSkip--;
      return;
    }
    out += s;
  };
  const n = rtf.length;
  let i = 0;
  while (i < n) {
    const ch = rtf[i]!;
    if (ch === '{') {
      stack.push({ skip, uc });
      i++;
    } else if (ch === '}') {
      const s = stack.pop();
      if (s) ({ skip, uc } = s);
      i++;
    } else if (ch === '\\') {
      const next = rtf[i + 1];
      if (next === undefined) break;
      if (/[a-zA-Z]/.test(next)) {
        let j = i + 1;
        while (j < n && /[a-zA-Z]/.test(rtf[j]!)) j++;
        const word = rtf.slice(i + 1, j);
        let param: number | null = null;
        if (rtf[j] === '-' || /\d/.test(rtf[j] ?? '')) {
          let k = j + 1;
          while (k < n && /\d/.test(rtf[k]!)) k++;
          param = parseInt(rtf.slice(j, k), 10);
          j = k;
        }
        if (rtf[j] === ' ') j++;
        i = j;
        if (skipGroups.has(word)) skip = true;
        else if (word === 'u' && param !== null) {
          emit(String.fromCharCode(param < 0 ? param + 65536 : param));
          ucSkip = uc;
        } else if (word === 'uc') uc = param ?? 1;
        else if (word === 'bin' && param) i += param;
        else if (word === 'ansicpg' && param) {
          try {
            decoder = new TextDecoder(`windows-${param}`);
          } catch {
            /* onbekende codetabel: blijf bij Windows-1252 */
          }
        } else if (symbols[word] !== undefined) emit(symbols[word]!);
      } else {
        i += 2;
        if (next === "'") {
          const byte = parseInt(rtf.slice(i, i + 2), 16);
          i += 2;
          if (Number.isFinite(byte)) emit(decoder.decode(new Uint8Array([byte])));
        } else if (next === '*') skip = true;
        else if (next === '~') emit(' ');
        else if (next === '_') emit('-');
        else if (next === '\n' || next === '\r') emit('\n');
        else if (next !== '-' && next !== ':') emit(next);
      }
    } else {
      if (ch !== '\r' && ch !== '\n') emit(ch);
      i++;
    }
  }
  return out
    .split('\n')
    .map((l) => l.replace(/\t+$/, '').trimEnd())
    .join('\n');
}
