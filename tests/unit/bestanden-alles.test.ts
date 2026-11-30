import { readFileSync } from 'node:fs';
import { zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { readWordFile, readWordFiles } from '@/lib/files/read';
import { itemsToText } from '@/lib/files/pdf';
import { decodeText, linesToRows, textToRows } from '@/lib/files/text';
import { guessLangs, guessTable, groupsOf, rowsToWords } from '@/lib/table';

const bytes = (name: string) => readFileSync(`tests/fixtures/woorden/${name}`);
const file = (name: string) => new File([bytes(name)], name);

/** Zoals Importeren: het werkblad met de meeste woordparen, met alle units. */
async function best(f: File) {
  const r = await readWordFile(f);
  if (r.type === 'foto') return { type: r.type, photos: r.photos?.length ?? 0, words: [], groups: [] as string[], langs: {}, sheets: [] as string[] };
  let top = { words: [] as { left: string; right: string }[], groups: [] as string[], langs: {} as object };
  for (const s of r.sheets) {
    const g = guessTable(s.rows);
    const words = rowsToWords(s.rows, g.headerRow, g.mapping);
    if (words.length > top.words.length) top = { words, groups: groupsOf(s.rows, g.headerRow, g.mapping.group), langs: guessLangs(s.rows, g, g.mapping) };
  }
  return { type: r.type, photos: 0, sheets: r.sheets.map((s) => s.name), ...top };
}

const pairs = (ws: { left: string; right: string }[]) => ws.map((w) => `${w.left}=${w.right}`);
const H3 = ['le chien=de hond', 'la maison=het huis', "l'école=de school"];
const H4 = ['la mer=de zee', 'le pain=het brood', 'voler=vliegen / stelen'];

describe('export uit een documenten-app: alle 1000 woorden', () => {
  test.each(['documenten-app-1000.docx', 'documenten-app-1000.md', 'documenten-app-1000.html'])('%s', async (name) => {
    const r = await best(file(name));
    expect(r.words).toHaveLength(1000);
    expect(r.words[0]).toEqual({ left: 'la boisson', right: 'de drank / het drankje' });
    expect(r.words[999]).toEqual({ left: 'vivant', right: 'levend' });
    expect(r.groups).toEqual([]);
    expect(r.langs).toEqual({ left: 'fr', right: 'nl' });
  });
});

describe('documenten met een tabel per hoofdstuk', () => {
  test.each(['frans-tabellen.docx', 'frans-tabellen.odt', 'frans-tabellen.rtf', 'frans-tabellen.doc', 'frans-tabellen.html', 'frans-tabellen.md'])('%s', async (name) => {
    const r = await best(file(name));
    expect(pairs(r.words)).toEqual([...H3, ...H4]);
    expect(r.groups).toEqual(['Hoofdstuk 3', 'Hoofdstuk 4']);
    expect(r.langs).toEqual({ left: 'fr', right: 'nl' });
  });
});

describe('presentaties', () => {
  test.each(['frans-dia.pptx', 'frans-dia.odp'])('%s: tabel op dia 1 en regels op dia 2', async (name) => {
    const r = await best(file(name));
    expect(pairs(r.words)).toEqual([...H3, ...H4]);
    expect(r.groups).toEqual(['Hoofdstuk 3', 'Hoofdstuk 4']);
  });
});

describe('bestanden uit andere leerprogramma’s', () => {
  test.each(['frans.json', 'frans.t2k', 'frans.wrts'])('%s', async (name) => {
    const r = await best(file(name));
    expect(pairs(r.words)).toEqual([...H3, ...H4]);
    expect(r.langs).toEqual({ left: 'fr', right: 'nl' });
  });
});

describe('gekke tekstbestanden', () => {
  test('UTF-16 zonder BOM (Kladblok "Unicode")', async () => {
    expect(pairs((await best(file('frans-utf16.txt'))).words)).toEqual(H3);
  });

  test('pijltjes als scheiding, met een hoofdstuk erboven', async () => {
    const r = await best(file('frans-pijlen.txt'));
    expect(pairs(r.words)).toEqual(H3);
  });

  test('verschillende scheidingstekens door elkaar', () => {
    const rows = linesToRows('le chien = de hond\nla maison\thet huis\nla mer → de zee\nle pain - het brood');
    expect(rows.slice(1).map((r) => `${r[0]}=${r[1]}`)).toEqual(['le chien=de hond', 'la maison=het huis', 'la mer=de zee', 'le pain=het brood']);
  });

  test('een kopjesregel ("Frans – Nederlands") is geen woordpaar', () => {
    const rows = linesToRows('Frans – Nederlands\nle chien – de hond');
    expect(rows.slice(1).map((r) => r[0])).toEqual(['le chien']);
  });

  test('tabel met tabs onder een titel, met een nummerkolom', () => {
    const rows = textToRows('Woordenlijst\n\nNr.\tFrans\tNederlands\n1\tle chien\tde hond\n2\tla maison\thet huis');
    const g = guessTable(rows);
    expect(pairs(rowsToWords(rows, g.headerRow, g.mapping))).toEqual(['le chien=de hond', 'la maison=het huis']);
  });

  test('zonder kopjes wordt een kolom met alleen nummers overgeslagen', () => {
    const rows = [['1', 'le chien', 'de hond'], ['2', 'la maison', 'het huis']];
    const g = guessTable(rows);
    expect(pairs(rowsToWords(rows, g.headerRow, g.mapping))).toEqual(['le chien=de hond', 'la maison=het huis']);
  });

  test('UTF-16 zonder BOM wordt herkend', () => {
    expect(decodeText(new Uint8Array([0x63, 0, 0x61, 0, 0x66, 0, 0xe9, 0]))).toBe('café');
  });

  test('woorden tussen onleesbare tekens in een onbekend bestand', async () => {
    const junk = new Uint8Array([0, 1, 2, 3, 0, 0, 255, 254, 7]);
    const text = new TextEncoder().encode('le chien = de hond\nla maison = het huis\nla mer = de zee\n');
    const r = await best(new File([junk, text, junk], 'raar.wpd'));
    expect(pairs(r.words)).toEqual(['le chien=de hond', 'la maison=het huis', 'la mer=de zee']);
  });
});

describe('foto’s in plaats van tekst', () => {
  test('Pages-bestand van Apple: het voorbeeldplaatje gaat naar Foto scannen', async () => {
    const r = await readWordFile(file('frans.pages'));
    expect(r.type).toBe('foto');
    expect(r.type === 'foto' && r.photos?.map((p) => p.name)).toEqual(['frans.jpg']);
  });

  test('Word-document met alleen een foto van het boek', async () => {
    const r = await readWordFile(file('alleen-plaatje.docx'));
    expect(r.type).toBe('foto');
    expect(r.type === 'foto' && r.photos?.length).toBe(1);
  });

  test('een video is geen foto', async () => {
    const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0]);
    await expect(readWordFile(new File([mp4], 'filmpje.mp4'))).rejects.toThrow(/niet lezen|video/i);
  });
});

describe('ingepakt en meerdere bestanden', () => {
  test('zip met een Excel- en een tekstbestand (en Mac-rommel)', async () => {
    const zip = zipSync({
      '__MACOSX/map/._frans.xlsx': new Uint8Array([0, 5, 22, 7]),
      'map/frans.xlsx': new Uint8Array(bytes('frans.xlsx')),
      'map/pijlen.txt': new Uint8Array(bytes('frans-pijlen.txt')),
    });
    const r = await readWordFile(new File([zip], 'woorden.zip'));
    expect(r.type === 'foto' ? [] : r.sheets.map((s) => s.name)).toEqual(['frans.xlsx', 'pijlen.txt']);
  });

  test('meerdere bestanden tegelijk kiezen', async () => {
    const r = await readWordFiles([file('frans-pijlen.txt'), file('frans.json')]);
    expect(r.type === 'foto' ? [] : r.sheets.map((s) => s.name)).toEqual(['frans-pijlen.txt', 'frans.json']);
  });

  test('RTF zonder woordjes geeft een duidelijke melding', async () => {
    await expect(readWordFile(new File(['{\\rtf1 hallo}'], 'x.rtf'))).rejects.toThrow(/geen woord/i);
  });
});

describe('PDF met smalle tabelkolommen', () => {
  // Zo levert pdf.js de tabel uit tabel-smal.pdf aan: kleine gaten tussen de kolommen.
  const cell = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 7, height: 14 });
  const items = [
    cell('Nr.', 40, 700), cell('Frans', 62, 700), cell('Nederlands', 190, 700),
    cell('1', 40, 680), cell('le chien', 62, 680), cell('de hond', 190, 680),
    cell('2', 40, 660), cell('la maison', 62, 660), cell('het huis', 190, 660),
    cell('3', 40, 640), cell("l'école", 62, 640), cell('de school', 190, 640),
  ];

  test('kolommen worden herkend aan hun vaste plek, niet aan de grootte van het gat', () => {
    expect(itemsToText(items).split('\n')).toEqual(['Nr.\tFrans\tNederlands', '1\tle chien\tde hond', '2\tla maison\thet huis', "3\tl'école\tde school"]);
  });
});
