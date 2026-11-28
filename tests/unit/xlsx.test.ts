import { describe, expect, test } from 'vitest';
import { decodeXml, detectKind, parseSharedStrings, parseSheet, readXlsx, SpreadsheetError } from '@/lib/files/xlsx';
import { colName, groupsOf, guessTable, languageFromHeader, rowsToWords } from '@/lib/table';
import { makeXlsx } from '../helpers/xlsx';

const methodSheet = [
  ['TITEL BOVENAAN', null, null, null, null, null],
  [null, null, null, null, null, 'Uitleg over de lijst'],
  ['English', 'Part of speech', 'Translation', 'Example sentence', 'Unit', 'Lesson'],
  ['  window ', 'n', 'raam ', ' Open the window.', 'Unit 1', '1A'],
  ['(go) shopping', 'v', '(gaan) winkelen', 'We go shopping.', 'Unit 1', '1B'],
  ['', null, null, null, null, null],
  ['bridge', 'n', 'brug', 'A long bridge.', 'Unit 2', '2A'],
  ['tomorrow', 'adv', null, 'See you.', 'Unit 2', '2A'],
];

describe('Excel lezen', () => {
  test('herkent het soort bestand', () => {
    expect(detectKind(makeXlsx([{ name: 'a', rows: [['x']] }]))).toBe('zip');
    expect(detectKind(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1]))).toBe('xls');
    expect(detectKind(new TextEncoder().encode('links;rechts'))).toBe('text');
  });

  test('leest werkbladen, namen en cellen', () => {
    const sheets = readXlsx(makeXlsx([{ name: 'Niveau 1 ', rows: methodSheet }, { name: 'B & C', rows: [['a', 2]] }]));
    expect(sheets.map((s) => s.name)).toEqual(['Niveau 1', 'B & C']);
    expect(sheets[0]!.rows[2]).toEqual(['English', 'Part of speech', 'Translation', 'Example sentence', 'Unit', 'Lesson']);
    expect(sheets[0]!.rows[1]![5]).toBe('Uitleg over de lijst');
    expect(sheets[0]!.rows[1]![0]).toBe('');
    expect(sheets[1]!.rows[0]).toEqual(['a', '2']);
  });

  test('gedeelde teksten met opmaak, tekens en uitspraakhulp', () => {
    expect(parseSharedStrings('<sst><si><r><t>gro</t></r><r><rPr/><t>ß</t></r><rPh><t>x</t></rPh></si><si><t/></si><si><t>a &amp; b &#233;_x000A_c</t></si></sst>'))
      .toEqual(['groß', '', 'a & b é\nc']);
    expect(decodeXml('&lt;&gt;&quot;&apos;&#x1F600;')).toBe('<>"\'😀');
  });

  test('cellen zonder r-attribuut, lege cellen en inline tekst', () => {
    const rows = parseSheet('<sheetData><row><c t="inlineStr"><is><t>hond</t></is></c><c/><c t="str"><v>dog</v></c></row><row r="3"><c r="C3" t="b"><v>1</v></c></row></sheetData>', []);
    expect(rows).toEqual([['hond', '', 'dog'], [], ['', '', 'WAAR']]);
  });

  test('kapot bestand geeft een duidelijke melding', () => {
    expect(() => readXlsx(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toThrow(SpreadsheetError);
  });
});

describe('Kolommen raden', () => {
  test('methodelijst: kopjes, talen en units', () => {
    const g = guessTable(methodSheet.map((r) => r.map((c) => (c === null ? '' : String(c)))));
    expect(g.headerRow).toBe(2);
    expect(g.mapping).toMatchObject({ left: 0, right: 2, example: 3, group: 4, note: -1 });
    expect(g.langLeft).toBe('en');
    expect(g.langRight).toBe('nl');
    const rows = methodSheet.map((r) => r.map((c) => (c === null ? '' : String(c))));
    expect(groupsOf(rows, g.headerRow, g.mapping.group)).toEqual(['Unit 1', 'Unit 2']);
    expect(rowsToWords(rows, g.headerRow, g.mapping)).toEqual([
      { left: 'window', right: 'raam', example: 'Open the window.' },
      { left: '(go) shopping', right: '(gaan) winkelen', example: 'We go shopping.' },
      { left: 'bridge', right: 'brug', example: 'A long bridge.' },
    ]);
    expect(rowsToWords(rows, g.headerRow, g.mapping, new Set(['Unit 2'])).map((w) => w.left)).toEqual(['bridge']);
  });

  test('kolommen met taalnamen (Frans / Nederlands)', () => {
    const g = guessTable([['Frans', 'Nederlands', 'Hoofdstuk'], ['la maison', 'het huis', '1']]);
    expect(g.mapping).toMatchObject({ left: 0, right: 1, group: 2 });
    expect([g.langLeft, g.langRight]).toEqual(['fr', 'nl']);
  });

  test('onze eigen CSV-kopjes', () => {
    const g = guessTable([['links', 'rechts', 'lidwoord', 'extra vormen', 'voorbeeldzin', 'notitie'], ['maison', 'huis', 'la', '', 'Ma maison.', 'vrouwelijk']]);
    expect(g.mapping).toEqual({ left: 0, right: 1, article: 2, extraForms: 3, example: 4, note: 5, group: -1 });
  });

  test('zonder kopjes: eerste kolom links, tweede rechts', () => {
    const g = guessTable([['chien', 'hond'], ['chat', 'kat']]);
    expect(g.headerRow).toBe(-1);
    expect(rowsToWords([['chien', 'hond'], ['chat', 'kat']], g.headerRow, g.mapping)).toHaveLength(2);
  });

  test('werkblad zonder vertalingen', () => {
    const g = guessTable([['English', 'Phonetics', 'Example sentence', 'Unit'], ['overcome', '/x/', 'He overcame it.', 'Unit 1']]);
    expect(g.mapping.right).toBe(-1);
    expect(g.mapping.left).toBe(0);
  });

  test('taalnamen en kolomletters', () => {
    expect(languageFromHeader(' Deutsch ')).toBe('de');
    expect(languageFromHeader('Français')).toBe('fr');
    expect(languageFromHeader('Spanish')).toBe('es');
    expect(languageFromHeader('Unit')).toBeUndefined();
    expect([colName(0), colName(25), colName(26), colName(27)]).toEqual(['A', 'Z', 'AA', 'AB']);
  });
});
