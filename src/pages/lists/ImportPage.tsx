import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/ui/PageHeader';
import { BackLink } from '@/components/ui/BackLink';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Field, Select } from '@/components/ui/Field';
import { LanguageSelect } from '@/components/ui/LanguageSelect';
import type { LanguageCode } from '@/data/languages';
import { useList, useLists } from '@/features/lists/hooks';
import { createList, getWords, saveList, type WordInput } from '@/features/lists/repo';
import { WordTable } from '@/features/lists/components/WordTable';
import { parsePasted, separatorLabels, type Separator } from '@/lib/parse';
import { detectDelimiter, parseCsvCells } from '@/lib/csv';
import { detectKind, readXlsx, SpreadsheetError, type Sheet } from '@/lib/xlsx';
import { groupsOf, guessTable, rowsToWords, type Mapping, type Role, type TableGuess } from '@/lib/table';
import { SelectAll } from '@/components/ui/SelectAll';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/cn';

type Tab = 'plakken' | 'bestand';

const roleLabels: [Role, string][] = [
  ['left', 'Woord (links)'],
  ['right', 'Vertaling (rechts)'],
  ['example', 'Voorbeeldzin'],
  ['article', 'Lidwoord'],
  ['extraForms', 'Extra vormen'],
  ['note', 'Notitie'],
  ['group', 'Per unit / hoofdstuk kiezen'],
];

/** Leest een gekozen bestand: Excel (.xlsx) of tekst (CSV/TSV). */
async function readTableFile(file: File): Promise<Sheet[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = detectKind(bytes);
  if (kind === 'xls') throw new SpreadsheetError('Dit is een oud Excel-bestand (.xls). Open het in Excel en kies Bestand → Opslaan als → Excel-werkmap (.xlsx). Of sla het op als CSV.');
  if (kind === 'zip') {
    if (/\.(ods|numbers)$/i.test(file.name)) throw new SpreadsheetError('Dit bestand kan Woordwerk nog niet lezen. Sla het op als Excel-werkmap (.xlsx) of als CSV.');
    return readXlsx(bytes);
  }
  const text = new TextDecoder().decode(bytes);
  if (/\u0000|\ufffd{3}/.test(text.slice(0, 2000))) throw new SpreadsheetError('Dit bestand kan Woordwerk niet lezen. Kies een Excel-bestand (.xlsx) of een CSV-bestand.');
  return [{ name: file.name, rows: parseCsvCells(text, detectDelimiter(text)) }];
}


export function ImportPage() {
  const [params] = useSearchParams();
  const targetId = params.get('lijst') ?? undefined;
  const target = useList(targetId);
  const lists = useLists();
  const navigate = useNavigate();

  const [tab, setTab] = useState<Tab>('plakken');
  const [text, setText] = useState('');
  const [sep, setSep] = useState<Separator | 'auto'>('auto');
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [guess, setGuess] = useState<TableGuess | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [groups, setGroups] = useState<Set<string>>(new Set());
  const [fileError, setFileError] = useState('');
  const [title, setTitle] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [langLeft, setLangLeft] = useState<LanguageCode>('fr');
  const [langRight, setLangRight] = useState<LanguageCode>('nl');
  const [into, setInto] = useState<string>(targetId ?? '');
  const [error, setError] = useState('');

  const parsed = useMemo(() => parsePasted(text, sep === 'auto' ? undefined : sep), [text, sep]);
  const sheet = sheets[sheetIdx];
  const allGroups = useMemo(() => (sheet && guess && mapping ? groupsOf(sheet.rows, guess.headerRow, mapping.group) : []), [sheet, guess, mapping]);
  const fileWords = useMemo(
    () => (sheet && guess && mapping ? rowsToWords(sheet.rows, guess.headerRow, mapping, mapping.group >= 0 ? groups : undefined) : []),
    [sheet, guess, mapping, groups],
  );
  const words: WordInput[] = tab === 'plakken' ? parsed.pairs : fileWords;

  const baseName = fileName.replace(/\.(csv|tsv|txt|xlsx)$/i, '');
  const autoTitle = (s: Sheet | undefined, chosen: string[]) =>
    [baseName, sheets.length > 1 || s?.name !== fileName ? s?.name : '', chosen.length === 1 ? chosen[0] : ''].filter(Boolean).join(' – ');

  const shownTitle = titleTouched || tab === 'plakken' || !fileName ? title : autoTitle(sheet, allGroups.filter((g) => groups.has(g)));

  const chooseSheet = (all: Sheet[], i: number) => {
    const s = all[i];
    if (!s) return;
    const g = guessTable(s.rows);
    setSheetIdx(i);
    setGuess(g);
    setMapping(g.mapping);
    const gs = groupsOf(s.rows, g.headerRow, g.mapping.group);
    // Eerste unit alvast aangevinkt: zo begin je met een lijst van één hoofdstuk.
    setGroups(new Set(gs.slice(0, 1)));
    if (g.langLeft) setLangLeft(g.langLeft);
    if (g.langRight) setLangRight(g.langRight);
  };
  const intoList = lists?.find((l) => l.id === into);


  const submit = async () => {
    if (words.length === 0) return setError('Er zijn nog geen woorden gevonden.');
    if (into) {
      const existing = await getWords(into);
      await saveList(into, {}, [...existing, ...words]);
      toast(`${words.length} woorden toegevoegd`);
      navigate(`/lijsten/${into}`);
    } else {
      if (!shownTitle.trim()) return setError('Geef de nieuwe lijst een titel.');
      const id = await createList({ title: shownTitle.trim(), langLeft, langRight, tags: [] }, words);
      toast('Lijst opgeslagen');
      navigate(`/lijsten/${id}`);
    }
  };

  return (
    <>
      <BackLink to={targetId ? `/lijsten/${targetId}` : '/lijsten'}>{target ? target.title : 'Mijn lijsten'}</BackLink>
      <PageHeader title="Woorden importeren" intro="Plak tekst uit een document, of kies een Excel- of CSV-bestand." />

      <div role="tablist" aria-label="Manier van importeren" className="mb-4 inline-flex rounded-2xl bg-surface-2 p-1">
        {(['plakken', 'bestand'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn('h-11 rounded-xl px-5 font-semibold', tab === t ? 'bg-surface text-ink shadow-soft' : 'text-ink-soft')}
          >
            {t === 'plakken' ? 'Tekst plakken' : 'Excel of CSV'}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          {tab === 'plakken' ? (
            <>
              <Field label="Plak hier je woorden, één paar per regel">
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={10}
                  placeholder={'la maison = het huis\nle chien = de hond\nl\'école = de school'}
                  className="w-full rounded-[var(--radius-control)] border border-line bg-surface p-3.5 text-[15px] text-ink placeholder:text-ink-soft focus-visible:border-primary"
                />
              </Field>
              <Field label="Scheidingsteken">
                <Select value={sep} onChange={(e) => setSep(e.target.value as Separator | 'auto')}>
                  <option value="auto">
                    Automatisch{parsed.separator && sep === 'auto' ? `: ${separatorLabels[parsed.separator]}` : ''}
                  </option>
                  {(Object.keys(separatorLabels) as Separator[]).map((s) => (
                    <option key={s} value={s}>
                      {separatorLabels[s]}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          ) : (
            <>
              <Field label="Excel- of CSV-bestand" hint="Woordwerk zoekt zelf de kolommen. Klopt het niet? Kies ze hieronder.">
                <input
                  type="file"
                  accept=".xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="block w-full text-sm file:mr-3 file:h-11 file:rounded-xl file:border-0 file:bg-primary file:px-4 file:font-semibold file:text-on-primary"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setFileError('');
                    setFileName(file.name);
                    setSheets([]);
                    setGuess(null);
                    setMapping(null);
                    try {
                      const all = (await readTableFile(file)).filter((s) => s.rows.some((r) => r.some((c) => c.trim())));
                      if (all.length === 0) throw new SpreadsheetError('Dit bestand is leeg.');
                      setSheets(all);
                      // Begin bij het eerste werkblad waar echt woordparen in staan.
                      const first = Math.max(0, all.findIndex((s) => { const g = guessTable(s.rows); return rowsToWords(s.rows, g.headerRow, g.mapping).length > 0; }));
                      chooseSheet(all, first);
                    } catch (err) {
                      setFileError(err instanceof SpreadsheetError ? err.message : 'Dit bestand kan Woordwerk niet lezen. Kies een Excel-bestand (.xlsx) of een CSV-bestand.');
                    }
                  }}
                />
              </Field>
              {fileError && <p role="alert" className="rounded-2xl bg-danger/10 p-3 font-semibold text-danger">{fileError}</p>}

              {sheet && guess && mapping && (
                <section className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
                  {sheets.length > 1 && (
                    <Field label="Werkblad">
                      <Select value={sheetIdx} onChange={(e) => chooseSheet(sheets, Number(e.target.value))}>
                        {sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
                      </Select>
                    </Field>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {roleLabels.map(([role, label]) => (
                      <Field key={role} label={label}>
                        <Select value={mapping[role]} onChange={(e) => setMapping({ ...mapping, [role]: Number(e.target.value) })}>
                          <option value={-1}>Niet gebruiken</option>
                          {guess.columns.map((c) => <option key={c.index} value={c.index}>{c.label}</option>)}
                        </Select>
                      </Field>
                    ))}
                  </div>
                  {mapping.right < 0 && (
                    <p role="status" className="rounded-2xl bg-marker/30 p-3 text-sm font-semibold">
                      In dit werkblad staat geen kolom met vertalingen. Kies hierboven welke kolom de vertaling is, of kies een ander werkblad.
                    </p>
                  )}
                  {allGroups.length > 0 && (
                    <fieldset>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <legend className="text-sm font-semibold">Welke units wil je? ({groups.size} van {allGroups.length})</legend>
                        <SelectAll label="units" allOn={groups.size === allGroups.length} noneOn={groups.size === 0} onAll={() => setGroups(new Set(allGroups))} onNone={() => setGroups(new Set())} />
                      </div>
                      <div className="flex max-h-56 flex-wrap gap-2 overflow-y-auto">
                        {allGroups.map((g) => {
                          const on = groups.has(g);
                          return (
                            <label key={g} className={cn('inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm font-semibold', on ? 'border-primary bg-primary-soft text-primary-ink' : 'border-line')}>
                              <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={on} onChange={() => { const n = new Set(groups); if (on) n.delete(g); else n.add(g); setGroups(n); }} />
                              {g}
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  )}
                </section>
              )}
            </>
          )}

          <section className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
            <Field label="Opslaan in">
              <Select value={into} onChange={(e) => setInto(e.target.value)}>
                <option value="">Een nieuwe lijst</option>
                {lists?.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.title}
                  </option>
                ))}
              </Select>
            </Field>
            {!into && (
              <>
                <Field label="Titel van de nieuwe lijst">
                  <Input value={shownTitle} onChange={(e) => { setTitle(e.target.value); setTitleTouched(true); }} placeholder="Bijvoorbeeld: Unité 3" />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Taal links">
                    <LanguageSelect value={langLeft} onChange={setLangLeft} />
                  </Field>
                  <Field label="Taal rechts">
                    <LanguageSelect value={langRight} onChange={setLangRight} />
                  </Field>
                </div>
              </>
            )}
            {error && (
              <p role="alert" className="font-semibold text-danger">
                {error}
              </p>
            )}
            <Button size="lg" onClick={() => void submit()} disabled={words.length === 0}>
              {into ? `${words.length} woorden toevoegen aan ${intoList?.title ?? 'lijst'}` : `Lijst opslaan met ${words.length} woorden`}
            </Button>
          </section>
        </div>

        <div>
          <h2 className="mb-2 font-bold">Voorbeeld</h2>
          {words.length === 0 ? (
            <p className="text-ink-soft">{tab === 'bestand' && sheet ? 'Nog geen woordparen: kies een kolom voor het woord en de vertaling' + (allGroups.length ? ', en minstens één unit.' : '.') : 'Hier zie je wat Woordwerk herkent.'}</p>
          ) : (
            <>
              <p className="mb-2 text-sm text-ink-soft">{words.length} woordparen gevonden.</p>
              <WordTable words={words.slice(0, 100)} langLeft={intoList?.langLeft ?? langLeft} langRight={intoList?.langRight ?? langRight} />
            </>
          )}
          {tab === 'plakken' && parsed.skipped.length > 0 && (
            <div className="mt-3 rounded-2xl bg-marker/30 p-3 text-sm">
              <p className="font-semibold">Deze regels zijn overgeslagen (geen scheidingsteken gevonden):</p>
              <ul className="mt-1 list-inside list-disc">
                {parsed.skipped.slice(0, 8).map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
