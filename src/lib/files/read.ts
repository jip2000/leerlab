/**
 * ELK BESTAND → WERKBLADEN MET WOORDEN
 *
 * Je kiest gewoon een bestand. Woordwerk kijkt zelf wat het is (aan de inhoud, niet
 * alleen aan de naam) en leest het: Excel, Word, PDF, OpenDocument, CSV of tekst.
 * Een foto gaat naar Foto scannen.
 */
import { readDocx, readOds, readOdt, zipKind } from './documents';
import { readPdfText } from './pdf';
import { decodeText, looksLikeText, textToRows } from './text';
import { compoundKind, readXls } from './xls';
import { readXlsx, SpreadsheetError, type Sheet } from './xlsx';

export type FileType = 'excel' | 'word' | 'pdf' | 'tekst' | 'foto';

export const fileTypeLabels: Record<FileType, string> = {
  excel: 'Excel-bestand',
  word: 'Word-document',
  pdf: 'PDF',
  tekst: 'Tekstbestand',
  foto: 'Foto',
};

export type ReadResult = { type: Exclude<FileType, 'foto'>; sheets: Sheet[] } | { type: 'foto' };

const MAX_FILE = 25 * 1024 * 1024;

const saveAs = (what: string) => `Open het bestand en kies ${what}. Kies daarna dat nieuwe bestand.`;

function isImage(bytes: Uint8Array, file: File): boolean {
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8) return true; // jpg
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true; // png
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return true; // gif
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return true; // webp
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return true; // heic/avif
  return file.type.startsWith('image/');
}

const isPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

export async function readWordFile(file: File): Promise<ReadResult> {
  if (file.size === 0) throw new SpreadsheetError('Dit bestand is leeg.');
  if (file.size > MAX_FILE) throw new SpreadsheetError('Dit bestand is te groot (meer dan 25 MB).');
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (isImage(bytes, file)) return { type: 'foto' };
  if (isPdf(bytes)) {
    const text = await readPdfText(bytes);
    if (!text.trim()) throw new SpreadsheetError('In deze PDF staat geen tekst, alleen een plaatje (een scan). Maak er een foto of schermafbeelding van en kies die: dan leest Woordwerk de woorden.');
    return { type: 'pdf', sheets: [{ name: 'PDF', rows: textToRows(text) }] };
  }
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const kind = zipKind(bytes);
    if (kind === 'xlsx') return { type: 'excel', sheets: readXlsx(bytes) };
    if (kind === 'ods') return { type: 'excel', sheets: readOds(bytes) };
    if (kind === 'docx') return { type: 'word', sheets: readDocx(bytes) };
    if (kind === 'odt') return { type: 'word', sheets: readOdt(bytes) };
    if (kind === 'apple') throw new SpreadsheetError(`Dit is een Pages- of Numbers-bestand van Apple. ${saveAs('Exporteer naar → Excel (of Word)')}`);
    if (kind === 'pptx' || kind === 'odp') throw new SpreadsheetError('Dit is een presentatie. Zet de woordjes in Word, Excel of een tekstbestand, of maak een schermafbeelding en kies die.');
    throw new SpreadsheetError('Dit is een ingepakt bestand (zip). Pak het eerst uit en kies dan het bestand met de woordjes.');
  }
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    const kind = compoundKind(bytes);
    if (kind === 'xls') return { type: 'excel', sheets: readXls(bytes) };
    if (kind === 'beveiligd') throw new SpreadsheetError('Dit bestand is beveiligd met een wachtwoord. Haal het wachtwoord eraf en probeer het opnieuw.');
    if (kind === 'doc') throw new SpreadsheetError(`Dit is een oud Word-bestand (.doc). ${saveAs('Opslaan als → Word-document (.docx)')}`);
    if (kind === 'ppt') throw new SpreadsheetError('Dit is een presentatie. Zet de woordjes in Word, Excel of een tekstbestand, of maak een schermafbeelding en kies die.');
    throw new SpreadsheetError('Dit soort bestand kan Woordwerk niet lezen.');
  }
  if (bytes[0] === 0x7b && bytes[1] === 0x5c && bytes[2] === 0x72 && bytes[3] === 0x74) {
    throw new SpreadsheetError(`Dit is een RTF-bestand. ${saveAs('Opslaan als → Word-document (.docx)')}`);
  }
  const text = decodeText(bytes);
  if (!looksLikeText(text)) throw new SpreadsheetError('Dit soort bestand kan Woordwerk niet lezen. Kies een Excel-, Word-, PDF- of tekstbestand, of een foto.');
  const html = /^\s*<(!doctype html|html)/i.test(text);
  const plain = html ? new DOMParser().parseFromString(text, 'text/html').body.innerText : text;
  return { type: 'tekst', sheets: [{ name: 'Tekst', rows: textToRows(plain) }] };
}
