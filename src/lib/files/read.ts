/**
 * ELK BESTAND → WERKBLADEN MET WOORDEN
 *
 * Je kiest gewoon een bestand. Woordwerk kijkt zelf wat het is (aan de inhoud, niet
 * alleen aan de naam) en leest het: Excel, Word (ook oud .doc), PDF, OpenDocument,
 * PowerPoint, RTF, webpagina's, Markdown, CSV, tekst, JSON, XML (Teach2000, WRTS),
 * zip-bestanden en Apple Pages/Numbers/Keynote. Foto's, gescande PDF's en documenten met
 * alleen een plaatje gaan naar Foto scannen. Lukt het allemaal niet, dan zoeken we nog
 * naar leesbare regels tekst in het bestand.
 */
import { NoWordsError, readDocx, readOdp, readOds, readOdt, readPptx, unzip, zipImages, zipKind } from './documents';
import { htmlToSheets, isHtml } from './html';
import { readDoc, readPpt } from './office97';
import { readPdfText, renderPdfPages } from './pdf';
import { rtfToText } from './rtf';
import { jsonToSheets, xmlToSheets } from './structured';
import { decodeText, linesToRows, looksLikeText, textToSheets } from './text';
import { compoundKind, readXls } from './xls';
import { readXlsx, SpreadsheetError, type Sheet } from './xlsx';
import { guessTable, rowsToWords } from '@/lib/table';

export type FileType = 'excel' | 'word' | 'pdf' | 'tekst' | 'foto';

export const fileTypeLabels: Record<FileType, string> = {
  excel: 'Excel-bestand',
  word: 'Word-document',
  pdf: 'PDF',
  tekst: 'Tekstbestand',
  foto: 'Foto',
};

const extensionLabels: [RegExp, string][] = [
  [/\.(pptx?|odp|key)$/i, 'Presentatie'],
  [/\.rtf$/i, 'RTF-bestand'],
  [/\.(html?|xhtml|mht|mhtml)$/i, 'Webpagina'],
  [/\.(md|markdown)$/i, 'Markdown-bestand'],
  [/\.(zip|epub)$/i, 'Ingepakt bestand'],
  [/\.(json|xml|t2k|wrts)$/i, 'Lijst uit een ander programma'],
  [/\.(pages|numbers)$/i, 'Apple-bestand'],
];

/** Wat staat er boven het gelezen bestand: "Word-document gelezen", "Presentatie gelezen"… */
export function describeFile(name: string, type: FileType, count = 1): string {
  if (count > 1) return `${count} bestanden`;
  return extensionLabels.find(([re]) => re.test(name))?.[1] ?? fileTypeLabels[type];
}

/** Bij een foto: de foto's die naar Foto scannen gaan (zonder lijst: het gekozen bestand zelf). */
export type ReadResult = { type: Exclude<FileType, 'foto'>; sheets: Sheet[] } | { type: 'foto'; photos?: File[] };

const MAX_FILE = 25 * 1024 * 1024;
const MAX_DEPTH = 2; // zip in een zip in een zip, en dan stoppen

const cantRead = 'Dit soort bestand kan Woordwerk niet lezen. Kies een Excel-, Word-, PDF- of tekstbestand, of een foto.';

// "ftyp" + merk: heic/avif zijn foto's, mp4/mov/m4a zijn video of geluid.
const photoBrands = /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif|avis)/;

function mediaKind(b: Uint8Array, file: File): 'foto' | 'video' | null {
  if (b[0] === 0xff && b[1] === 0xd8) return 'foto'; // jpg
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'foto'; // png
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'foto'; // gif
  if (b[0] === 0x42 && b[1] === 0x4d && b.length > 26) return 'foto'; // bmp
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'foto'; // webp
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8]!, b[9]!, b[10]!, b[11]!);
    return photoBrands.test(brand) ? 'foto' : 'video';
  }
  if (file.type.startsWith('image/')) return 'foto';
  if (file.type.startsWith('video/') || file.type.startsWith('audio/')) return 'video';
  return null;
}

const isPdf = (b: Uint8Array) => {
  const head = new TextDecoder('latin1').decode(b.subarray(0, 1024));
  return head.includes('%PDF-');
};

const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07);
const isCompound = (b: Uint8Array) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

const baseName = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]{1,8}$/, '') || 'bestand';
const fileName = (name: string) => name.replace(/^.*[\\/]/, '');

/** Hoeveel woordparen levert het beste werkblad op? */
export function wordCount(sheets: Sheet[]): number {
  let most = 0;
  for (const s of sheets) {
    const g = guessTable(s.rows);
    most = Math.max(most, rowsToWords(s.rows, g.headerRow, g.mapping).length);
  }
  return most;
}

/** Laatste redmiddel: alle leesbare stukken tekst uit een bestand, en daarin regels zoeken. */
function rescue(bytes: Uint8Array): Sheet[] | null {
  const texts = [new TextDecoder('windows-1252').decode(bytes), new TextDecoder('utf-16le').decode(bytes)];
  for (const t of texts) {
    const runs = t.match(/[\p{L}\p{N}\p{P}\p{S}\p{Zs}\t]{3,}/gu) ?? [];
    const rows = linesToRows(runs.join('\n'));
    if (rows.length > 1) return [{ name: 'Tekst', rows }];
  }
  return null;
}

/** Tekst die al gedecodeerd is: webpagina, JSON, XML of gewone tekst. */
function readText(text: string): ReadResult {
  const start = text.trimStart();
  if (/^[[{]/.test(start)) {
    const s = jsonToSheets(text);
    if (s && wordCount(s)) return { type: 'tekst', sheets: s };
  }
  if (isHtml(text)) {
    try {
      const s = htmlToSheets(text);
      if (wordCount(s)) return { type: 'word', sheets: s };
    } catch (e) {
      if (!(e instanceof NoWordsError)) throw e;
    }
  }
  if (start.startsWith('<')) {
    const s = xmlToSheets(text);
    if (s && wordCount(s)) return { type: 'tekst', sheets: s };
  }
  return { type: 'tekst', sheets: textToSheets(text) };
}

async function readZip(bytes: Uint8Array, file: File, depth: number): Promise<ReadResult> {
  const kind = zipKind(bytes);
  const photosOf = () => zipImages(bytes, baseName(file.name));
  const orPhotos = (read: () => Sheet[], type: 'excel' | 'word'): ReadResult => {
    try {
      const sheets = read();
      if (wordCount(sheets) || type === 'excel') return { type, sheets };
    } catch (e) {
      if (!(e instanceof NoWordsError)) throw e;
    }
    const photos = photosOf();
    if (photos.length) return { type: 'foto', photos };
    throw new NoWordsError('Er staan geen woordjes in dit document.');
  };
  if (kind === 'xlsx') return { type: 'excel', sheets: readXlsx(bytes) };
  if (kind === 'ods') return { type: 'excel', sheets: readOds(bytes) };
  if (kind === 'docx') return orPhotos(() => readDocx(bytes), 'word');
  if (kind === 'odt') return orPhotos(() => readOdt(bytes), 'word');
  if (kind === 'pptx') return orPhotos(() => readPptx(bytes), 'word');
  if (kind === 'odp') return orPhotos(() => readOdp(bytes), 'word');
  if (kind === 'apple') {
    // Pages, Numbers en Keynote bewaren een voorbeeld van de eerste pagina als plaatje.
    const files = unzip(bytes, (n) => /^(preview\.jpg|preview-web\.jpg|QuickLook\/(Thumbnail|Preview)\.(jpg|png))$/i.test(n));
    const best = Object.entries(files).sort((a, b) => b[1].length - a[1].length)[0];
    if (best && best[1].length > 2000) return { type: 'foto', photos: [new File([best[1] as BlobPart], `${baseName(file.name)}.jpg`, { type: 'image/jpeg' })] };
    throw new SpreadsheetError('Dit is een Pages-, Numbers- of Keynote-bestand van Apple. Open het bestand en kies Exporteer naar → Excel (of Word). Kies daarna dat nieuwe bestand.');
  }
  // Een gewone zip (of .epub): lees de bestanden die erin zitten.
  if (depth >= MAX_DEPTH) throw new SpreadsheetError('Dit is een ingepakt bestand (zip). Pak het eerst uit en kies dan het bestand met de woordjes.');
  const inner = unzip(bytes, (n) => !/(^|\/)(__MACOSX|\.)/.test(n) && !n.endsWith('/'));
  const names = Object.keys(inner).sort();
  const files = names.filter((n) => inner[n]!.length > 0).slice(0, 50).map((n) => new File([inner[n]! as BlobPart], fileName(n)));
  return readMany(files, depth + 1, 'Dit ingepakte bestand (zip) bevat geen woordjes.');
}

async function readOne(file: File, depth: number): Promise<ReadResult> {
  if (file.size === 0) throw new SpreadsheetError('Dit bestand is leeg.');
  if (file.size > MAX_FILE) throw new SpreadsheetError('Dit bestand is te groot (meer dan 25 MB).');
  const bytes = new Uint8Array(await file.arrayBuffer());

  const media = mediaKind(bytes, file);
  if (media === 'foto') return { type: 'foto' };
  if (media === 'video') throw new SpreadsheetError('Dit is een video of geluidsbestand. Maak een schermafbeelding van de woordjes en kies die.');

  if (isPdf(bytes)) {
    const text = await readPdfText(bytes);
    const sheets = text.trim() ? textToSheets(text, 'PDF') : [];
    if (wordCount(sheets)) return { type: 'pdf', sheets };
    // Een scan (of alleen plaatjes): elke pagina als foto naar Foto scannen.
    const photos = await renderPdfPages(bytes, baseName(file.name));
    if (photos.length) return { type: 'foto', photos };
    if (!text.trim()) throw new SpreadsheetError('In deze PDF staat geen tekst, alleen een plaatje (een scan). Maak er een foto of schermafbeelding van en kies die: dan leest Woordwerk de woorden.');
    return { type: 'pdf', sheets };
  }
  if (isZip(bytes)) return readZip(bytes, file, depth);
  if (isCompound(bytes)) {
    const kind = compoundKind(bytes);
    if (kind === 'xls') return { type: 'excel', sheets: readXls(bytes) };
    if (kind === 'doc') return { type: 'word', sheets: readDoc(bytes) };
    if (kind === 'ppt') return { type: 'word', sheets: readPpt(bytes) };
    if (kind === 'beveiligd') throw new SpreadsheetError('Dit bestand is beveiligd met een wachtwoord. Haal het wachtwoord eraf en probeer het opnieuw.');
    throw new SpreadsheetError(cantRead);
  }
  const text = decodeText(bytes);
  if (/^\s*\{\\rtf/.test(text)) return { type: 'word', sheets: textToSheets(rtfToText(text)) };
  if (!looksLikeText(text)) throw new SpreadsheetError(cantRead);
  return readText(text);
}

/**
 * Leest één bestand. Geeft het geen woordjes, of gaat het lezen mis? Dan zoeken we nog naar
 * leesbare regels in het bestand, en anders volgt een duidelijke uitleg.
 */
async function readWithRescue(file: File, depth: number): Promise<ReadResult> {
  let problem: unknown = null;
  try {
    const r = await readOne(file, depth);
    if (r.type === 'foto' || wordCount(r.sheets)) return r;
    problem = new NoWordsError('Er staan geen woordjes in dit bestand. Staan ze er wel in? Kies dan bij "Kolommen zelf kiezen" welke kolom wat is.');
    if (r.sheets.some((s) => s.rows.length > 1)) return r; // wel een tabel: laat de kolommen kiezen
  } catch (e) {
    problem = e;
  }
  if (file.size > 0 && file.size <= MAX_FILE) {
    const saved = rescue(new Uint8Array(await file.arrayBuffer()));
    if (saved && wordCount(saved)) return { type: 'tekst', sheets: saved };
  }
  if (problem instanceof SpreadsheetError) throw problem;
  throw new SpreadsheetError(cantRead);
}

async function readMany(files: File[], depth: number, empty: string): Promise<ReadResult> {
  const photos: File[] = [];
  const sheets: Sheet[] = [];
  let type: Exclude<FileType, 'foto'> | null = null;
  let firstError: unknown = null;
  for (const f of files) {
    try {
      const r = await readWithRescue(f, depth);
      if (r.type === 'foto') photos.push(...(r.photos ?? [f]));
      else {
        type ??= r.type;
        for (const s of r.sheets) sheets.push({ ...s, name: r.sheets.length > 1 ? `${fileName(f.name)} – ${s.name}` : fileName(f.name) });
      }
    } catch (e) {
      firstError ??= e;
    }
  }
  if (sheets.length) return { type: type!, sheets };
  if (photos.length) return { type: 'foto', photos };
  if (firstError instanceof SpreadsheetError && files.length === 1) throw firstError;
  throw new SpreadsheetError(empty);
}

export async function readWordFile(file: File): Promise<ReadResult> {
  return readWithRescue(file, 0);
}

/** Meerdere bestanden tegelijk: alle werkbladen achter elkaar (foto's samen naar Foto scannen). */
export async function readWordFiles(files: File[]): Promise<ReadResult> {
  if (files.length === 1) return readWordFile(files[0]!);
  return readMany(files, 0, 'In deze bestanden staan geen woordjes.');
}
