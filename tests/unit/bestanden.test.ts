import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { readWordFile } from '@/lib/files/read';
import { itemsToText } from '@/lib/files/pdf';
import { decodeText, linesToRows, textToRows } from '@/lib/files/text';
import { guessLangs, guessLanguage, guessTable, groupsOf, rowsToWords } from '@/lib/table';

const file = (name: string) => new File([readFileSync(`tests/fixtures/woorden/${name}`)], name);

async function words(name: string, groups?: string[]) {
  const r = await readWordFile(file(name));
  if (r.type === 'foto') throw new Error('foto');
  const s = r.sheets[0]!;
  const g = guessTable(s.rows);
  return {
    type: r.type,
    sheets: r.sheets.map((x) => x.name),
    groups: groupsOf(s.rows, g.headerRow, g.mapping.group),
    langs: guessLangs(s.rows, g, g.mapping),
    words: rowsToWords(s.rows, g.headerRow, g.mapping, groups ? new Set(groups) : undefined),
  };
}

describe('elk soort bestand', () => {
  test.each(['frans.xlsx', 'frans.xls', 'frans.ods'])('%s: tabel met kopjes en hoofdstukken', async (name) => {
    const r = await words(name);
    expect(r.type).toBe('excel');
    expect(r.langs).toEqual({ left: 'fr', right: 'nl' });
    expect(r.groups).toEqual(['Hoofdstuk 1', 'Hoofdstuk 2']);
    expect(r.words).toHaveLength(5);
    expect(r.words[2]).toEqual({ left: "l'école", right: 'de school', example: "Je vais à l'école." });
  });

  test.each(['duits-tabel.docx', 'duits-tabel.odt'])('%s: tabel in een document', async (name) => {
    const r = await words(name);
    expect(r.type).toBe('word');
    expect(r.langs).toEqual({ left: 'de', right: 'nl' });
    expect(r.words.map((w) => `${w.left}=${w.right}`)).toEqual(['der Hund=de hond', 'die Straße=de straat', 'das Mädchen=het meisje', 'schön=mooi']);
  });

  test('Word met regels "woord = vertaling" en units als kopje', async () => {
    const r = await words('engels-regels.docx');
    const tekst = r.sheets.indexOf('Tekst');
    expect(tekst).toBeGreaterThanOrEqual(0);
    const res = await readWordFile(file('engels-regels.docx'));
    if (res.type === 'foto') throw new Error();
    const s = res.sheets[tekst]!;
    const g = guessTable(s.rows);
    expect(groupsOf(s.rows, g.headerRow, g.mapping.group)).toEqual(['Unit 1', 'Unit 2']);
    expect(rowsToWords(s.rows, g.headerRow, g.mapping, new Set(['Unit 2'])).map((w) => w.left)).toEqual(['to sing', 'beautiful', 'a bridge']);
    expect(guessLangs(s.rows, g, g.mapping)).toEqual({ left: 'en', right: 'nl' });
  });

  test('CSV uit oud Excel (Windows-tekens) houdt de accenten', async () => {
    const r = await words('frans-windows.csv');
    expect(r.type).toBe('tekst');
    expect(r.words.map((w) => w.left)).toEqual(['le café', 'la forêt', "l'élève"]);
  });

  test('tekstbestand met streepjes en een hoofdstuk', async () => {
    const r = await words('spaans.txt');
    expect(r.words).toEqual([{ left: 'el perro', right: 'de hond' }, { left: 'la niña', right: 'het meisje' }, { left: '¿qué?', right: 'wat?' }]);
    expect(r.langs.left).toBe('es');
  });

  test('foto wordt herkend', async () => {
    const r = await readWordFile(new File([readFileSync('public/icons/icon-192.png')], 'boek.png'));
    expect(r.type).toBe('foto');
  });

  test('duidelijke uitleg bij bestanden die niet kunnen', async () => {
    await expect(readWordFile(new File([new Uint8Array([0, 1, 2, 3, 0, 0, 0, 9, 200, 201])], 'x.bin'))).rejects.toThrow(/niet lezen/);
    await expect(readWordFile(new File(['{\\rtf1 hallo}'], 'x.rtf'))).rejects.toThrow(/geen woordjes/);
    await expect(readWordFile(new File([], 'leeg.txt'))).rejects.toThrow(/leeg/);
  });
});

describe('tekst en PDF-regels', () => {
  test('Windows-1252 en UTF-8', () => {
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe('café');
    expect(decodeText(new TextEncoder().encode('﻿café'))).toBe('café');
  });

  test('opsommingstekens en nummers weg', () => {
    expect(linesToRows('1. chat = kat\n• chien = hond\n- oiseau = vogel').slice(1).map((r) => r[0])).toEqual(['chat', 'chien', 'oiseau']);
  });

  test('komma in vertaling is geen kolom', () => {
    const rows = textToRows('bag = zak, tas\nhouse = huis, woning\ndog = hond');
    expect(rows.slice(1).map((r) => r[1])).toEqual(['zak, tas', 'huis, woning', 'hond']);
  });

  test('PDF-stukjes worden regels met kolommen', () => {
    const t = itemsToText([
      { str: 'der Hund', x: 50, y: 700, width: 50, height: 10 },
      { str: 'de hond', x: 250, y: 700.5, width: 40, height: 10 },
      { str: 'die', x: 50, y: 685, width: 15, height: 10 },
      { str: 'Katze', x: 68, y: 685, width: 30, height: 10 },
      { str: 'de kat', x: 250, y: 685, width: 30, height: 10 },
    ]);
    expect(t).toBe('der Hund\tde hond\ndie Katze\tde kat');
  });

  test('taal raden', () => {
    expect(guessLanguage(['la maison', 'le chien', 'être', "l'école"])).toBe('fr');
    expect(guessLanguage(['der Hund', 'die Katze', 'schön'])).toBe('de');
    expect(guessLanguage(['het huis', 'de hond', 'een brug'])).toBe('nl');
    expect(guessLanguage(['the house', 'to sing', 'beautiful'])).toBe('en');
    expect(guessLanguage(['собака'])).toBe('ru');
    expect(guessLanguage(['xyz'])).toBeUndefined();
  });
});
