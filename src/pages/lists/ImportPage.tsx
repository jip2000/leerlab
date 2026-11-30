import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CheckCircle2, ClipboardPaste, FileArchive, FileSpreadsheet, FileText, FileType2, Image, LoaderCircle, Presentation, Settings2, Upload } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { BackLink } from '@/components/ui/BackLink';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Field, Select } from '@/components/ui/Field';
import { LanguageSelect } from '@/components/ui/LanguageSelect';
import { SelectAll } from '@/components/ui/SelectAll';
import type { LanguageCode } from '@/data/languages';
import { useList, useLists } from '@/features/lists/hooks';
import { createList, getWords, saveList, type WordInput } from '@/features/lists/repo';
import { WordTable } from '@/features/lists/components/WordTable';
import { setPendingPhotos } from '@/features/scan/pending';
import { parsePasted, separatorLabels, type Separator } from '@/lib/parse';
import { describeFile, readWordFiles, type FileType } from '@/lib/files/read';
import { SpreadsheetError, type Sheet } from '@/lib/files/xlsx';
import { groupsOf, guessLangs, guessTable, rowsToWords, type Mapping, type Role, type TableGuess } from '@/lib/table';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/cn';

type Tab = 'bestand' | 'plakken';

const roleLabels: [Role, string][] = [
  ['left', 'Woord (links)'],
  ['right', 'Vertaling (rechts)'],
  ['example', 'Voorbeeldzin'],
  ['article', 'Lidwoord'],
  ['extraForms', 'Extra vormen'],
  ['note', 'Notitie'],
  ['group', 'Units / hoofdstukken'],
];

const kinds = [
  { icon: FileSpreadsheet, label: 'Excel' },
  { icon: FileText, label: 'Word' },
  { icon: FileType2, label: 'PDF' },
  { icon: Presentation, label: 'PowerPoint' },
  { icon: Image, label: 'Foto' },
  { icon: FileArchive, label: 'Zip' },
  { icon: ClipboardPaste, label: 'Tekst' },
];

const groupLabel = (g: string) => g || 'Zonder unit';

/** Eerste werkblad waar echt woordparen in staan. */
function bestSheet(sheets: Sheet[]): number {
  let best = 0;
  let most = 0;
  sheets.forEach((s, i) => {
    const g = guessTable(s.rows);
    const n = rowsToWords(s.rows, g.headerRow, g.mapping).length;
    if (n > most) {
      most = n;
      best = i;
    }
  });
  return best;
}

export function ImportPage() {
  const [params] = useSearchParams();
  const targetId = params.get('lijst') ?? undefined;
  const target = useList(targetId);
  const lists = useLists();
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<Tab>('bestand');
  const [text, setText] = useState('');
  const [sep, setSep] = useState<Separator | 'auto'>('auto');
  const [title, setTitle] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [langLeft, setLangLeft] = useState<LanguageCode>('fr');
  const [langRight, setLangRight] = useState<LanguageCode>('nl');
  const [langsGuessed, setLangsGuessed] = useState(false);
  const [into, setInto] = useState<string>(targetId ?? '');
  const [error, setError] = useState('');

  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState('');
  const [fileCount, setFileCount] = useState(1);
  const [fileType, setFileType] = useState<FileType | null>(null);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [guess, setGuess] = useState<TableGuess | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [groups, setGroups] = useState<Set<string>>(new Set());
  const [fileError, setFileError] = useState('');
  const [showColumns, setShowColumns] = useState(false);

  const parsed = useMemo(() => parsePasted(text, sep === 'auto' ? undefined : sep), [text, sep]);
  const sheet = sheets[sheetIdx];
  const allGroups = useMemo(() => (sheet && guess && mapping ? groupsOf(sheet.rows, guess.headerRow, mapping.group) : []), [sheet, guess, mapping]);
  const fileWords = useMemo(
    () => (sheet && guess && mapping ? rowsToWords(sheet.rows, guess.headerRow, mapping, allGroups.length ? groups : undefined) : []),
    [sheet, guess, mapping, groups, allGroups],
  );
  const words: WordInput[] = tab === 'plakken' ? parsed.pairs : fileWords;
  const intoList = lists?.find((l) => l.id === into);

  const baseName = fileName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_+/g, ' ').trim();
  const chosen = allGroups.filter((g) => groups.has(g));
  const autoTitle = [baseName, sheets.length > 1 ? sheet?.name : '', chosen.length === 1 ? groupLabel(chosen[0]!) : ''].filter(Boolean).join(' – ');
  const shownTitle = titleTouched || tab === 'plakken' || !fileName ? title : autoTitle;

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
    setShowColumns(g.mapping.right < 0);
    const langs = guessLangs(s.rows, g, g.mapping);
    if (langs.left) setLangLeft(langs.left);
    if (langs.right) setLangRight(langs.right);
    setLangsGuessed(!!langs.left && !!langs.right);
  };

  const openFiles = async (list: FileList | File[] | null | undefined) => {
    const files = Array.from(list ?? []);
    const file = files[0];
    if (!file) return;
    setFileError('');
    setError('');
    setBusy(true);
    try {
      const result = await readWordFiles(files);
      if (result.type === 'foto') {
        // Foto's (ook een gescande PDF of het plaatje uit een document) gaan naar Foto scannen.
        setPendingPhotos(result.photos ?? files);
        navigate('/scannen');
        return;
      }
      const usable = result.sheets.filter((s) => s.rows.some((r) => r.some((c) => c.trim())));
      if (usable.length === 0) throw new SpreadsheetError('Dit bestand is leeg.');
      setFileName(file.name);
      setFileCount(files.length);
      setFileType(result.type);
      setSheets(usable);
      setTitleTouched(false);
      chooseSheet(usable, bestSheet(usable));
    } catch (err) {
      setFileName('');
      setFileType(null);
      setSheets([]);
      setFileError(err instanceof SpreadsheetError ? err.message : 'Dit bestand kan Woordwerk niet lezen. Kies een Excel-, Word-, PDF- of tekstbestand, of een foto.');
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const submit = async () => {
    if (words.length === 0) return setError('Er zijn nog geen woorden gevonden.');
    if (into) {
      const existing = await getWords(into);
      await saveList(into, {}, [...existing, ...words]);
      toast(`${words.length} woorden toegevoegd`);
      navigate(`/lijsten/${into}`);
    } else {
      if (!shownTitle.trim()) return setError('Geef de nieuwe lijst een naam.');
      const id = await createList({ title: shownTitle.trim(), langLeft, langRight, tags: [] }, words);
      toast('Lijst opgeslagen');
      navigate(`/lijsten/${id}`);
    }
  };

  const hasFile = tab === 'bestand' && !!sheet && !!guess && !!mapping;
  const ready = tab === 'plakken' || hasFile;

  // Een bestand of schermafbeelding plakken (Ctrl+V) werkt ook, behalve als je in een tekstvak typt.
  useEffect(() => {
    if (tab !== 'bestand') return;
    const onPaste = (e: ClipboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"]')) return;
      const pasted = Array.from(e.clipboardData?.files ?? []);
      if (pasted.length) {
        e.preventDefault();
        void openFiles(pasted);
        return;
      }
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (text.trim()) {
        e.preventDefault();
        setTab('plakken');
        setText(text);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }); // elke render opnieuw, zodat openFiles de nieuwste gegevens gebruikt

  return (
    <>
      <BackLink to={targetId ? `/lijsten/${targetId}` : '/lijsten'}>{target ? target.title : 'Mijn lijsten'}</BackLink>
      <PageHeader title="Woorden importeren" intro="Heb je je woordjes al ergens staan? Kies het bestand. Woordwerk zoekt de woorden er zelf uit." />

      <div role="tablist" aria-label="Manier van importeren" className="mb-4 inline-flex rounded-2xl bg-surface-2 p-1">
        {(['bestand', 'plakken'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn('flex h-11 items-center gap-2 rounded-xl px-4 font-semibold', tab === t ? 'bg-surface text-ink shadow-soft' : 'text-ink-soft')}
          >
            {t === 'bestand' ? <Upload size={18} aria-hidden="true" /> : <ClipboardPaste size={18} aria-hidden="true" />}
            {t === 'bestand' ? 'Bestand kiezen' : 'Tekst plakken'}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          {tab === 'bestand' ? (
            <>
              {/* Stap 1: bestand kiezen */}
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  if (e.dataTransfer.files.length) return void openFiles(e.dataTransfer.files);
                  // Tekst uit een ander programma hierheen gesleept: dan als geplakte tekst.
                  const dropped = e.dataTransfer.getData('text/plain');
                  if (dropped.trim()) {
                    setTab('plakken');
                    setText(dropped);
                  }
                }}
                className={cn(
                  'flex cursor-pointer flex-col items-center gap-3 rounded-[var(--radius-card)] border-2 border-dashed p-6 text-center transition-colors focus-within:border-primary',
                  dragging ? 'border-primary bg-primary-soft' : hasFile ? 'border-line bg-surface' : 'border-primary/60 bg-surface hover:bg-primary-soft/50',
                )}
              >
                <input ref={fileInput} type="file" multiple className="sr-only" aria-label="Bestand met woordjes kiezen" onChange={(e) => void openFiles(e.target.files)} />
                {busy ? (
                  <>
                    <LoaderCircle size={40} className="animate-spin text-primary-ink" aria-hidden="true" />
                    <span role="status" className="text-lg font-bold">Bestand lezen…</span>
                  </>
                ) : hasFile ? (
                  <>
                    <CheckCircle2 size={40} className="text-primary-ink" aria-hidden="true" />
                    <span role="status" className="text-lg font-bold">
                      {fileType ? describeFile(fileName, fileType, fileCount) : 'Bestand'} gelezen
                    </span>
                    <span className="max-w-full truncate text-sm text-ink-soft">{fileCount > 1 ? `${fileName} en nog ${fileCount - 1}` : fileName}</span>
                    <span className="text-sm font-semibold text-primary-ink underline underline-offset-2">Ander bestand kiezen</span>
                  </>
                ) : (
                  <>
                    <span className="grid h-16 w-16 place-items-center rounded-full bg-primary text-on-primary">
                      <Upload size={30} aria-hidden="true" />
                    </span>
                    <span className="text-xl font-extrabold">Kies je bestand</span>
                    <span className="text-sm text-ink-soft">of sleep het hierheen</span>
                    <span className="mt-1 text-sm font-semibold">Elk soort bestand mag:</span>
                    <ul className="flex flex-wrap justify-center gap-2" aria-label="Soorten bestanden">
                      {kinds.map(({ icon: Icon, label }) => (
                        <li key={label} className="flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1.5 text-sm font-semibold">
                          <Icon size={16} aria-hidden="true" /> {label}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </label>
              {fileError && (
                <p role="alert" className="rounded-2xl bg-danger/10 p-4 font-semibold text-danger">
                  {fileError}
                </p>
              )}

              {/* Stap 2: welk deel */}
              {hasFile && (sheets.length > 1 || allGroups.length > 0) && (
                <section className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
                  <h2 className="text-lg font-bold">Welke woorden wil je?</h2>
                  {sheets.length > 1 && (
                    <Field label="Werkblad">
                      <Select value={sheetIdx} onChange={(e) => chooseSheet(sheets, Number(e.target.value))}>
                        {sheets.map((s, i) => (
                          <option key={i} value={i}>
                            {s.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                  {allGroups.length > 0 && (
                    <fieldset>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <legend className="text-sm font-semibold">
                          Units ({groups.size} van {allGroups.length} gekozen)
                        </legend>
                        <SelectAll label="units" allOn={groups.size === allGroups.length} noneOn={groups.size === 0} onAll={() => setGroups(new Set(allGroups))} onNone={() => setGroups(new Set())} />
                      </div>
                      <div className="flex max-h-56 flex-wrap gap-2 overflow-y-auto">
                        {allGroups.map((g) => {
                          const on = groups.has(g);
                          return (
                            <label key={g || '-'} className={cn('inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm font-semibold', on ? 'border-primary bg-primary-soft text-primary-ink' : 'border-line')}>
                              <input
                                type="checkbox"
                                className="h-4 w-4 accent-[var(--primary)]"
                                checked={on}
                                onChange={() => {
                                  const n = new Set(groups);
                                  if (on) n.delete(g);
                                  else n.add(g);
                                  setGroups(n);
                                }}
                              />
                              {groupLabel(g)}
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  )}
                </section>
              )}

              {hasFile && mapping.right < 0 && (
                <p role="status" className="rounded-2xl bg-marker/30 p-4 font-semibold">
                  {sheets.length > 1 ? 'In dit werkblad' : 'In dit bestand'} staan geen vertalingen. Kies hieronder welke kolom de vertaling is{sheets.length > 1 ? ', of kies een ander werkblad' : ''}.
                </p>
              )}

              {hasFile && (
                <details open={showColumns} onToggle={(e) => setShowColumns(e.currentTarget.open)} className="rounded-[var(--radius-card)] border border-line bg-surface">
                  <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-5 py-3 font-semibold">
                    <Settings2 size={18} aria-hidden="true" /> Klopt er iets niet? Kolommen zelf kiezen
                  </summary>
                  <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2">
                    {roleLabels.map(([role, label]) => (
                      <Field key={role} label={label}>
                        <Select value={mapping[role]} onChange={(e) => setMapping({ ...mapping, [role]: Number(e.target.value) })}>
                          <option value={-1}>Niet gebruiken</option>
                          {guess.columns.map((c) => (
                            <option key={c.index} value={c.index}>
                              {c.label}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    ))}
                  </div>
                </details>
              )}
            </>
          ) : (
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
                  <option value="auto">Automatisch{parsed.separator && sep === 'auto' ? `: ${separatorLabels[parsed.separator]}` : ''}</option>
                  {(Object.keys(separatorLabels) as Separator[]).map((s) => (
                    <option key={s} value={s}>
                      {separatorLabels[s]}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}

          {/* Stap 3: opslaan */}
          {ready && (
            <section className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
              <h2 className="text-lg font-bold">Opslaan</h2>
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
                    <Input
                      value={shownTitle}
                      onChange={(e) => {
                        setTitle(e.target.value);
                        setTitleTouched(true);
                      }}
                      placeholder="Bijvoorbeeld: Unité 3"
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Taal links">
                      <LanguageSelect value={langLeft} onChange={setLangLeft} />
                    </Field>
                    <Field label="Taal rechts">
                      <LanguageSelect value={langRight} onChange={setLangRight} />
                    </Field>
                  </div>
                  {tab === 'bestand' && !langsGuessed && <p className="-mt-2 text-sm text-ink-soft">Kijk even of de talen kloppen.</p>}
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
          )}
        </div>

        <div>
          <h2 className="mb-2 font-bold">Voorbeeld</h2>
          {words.length === 0 ? (
            <p className="text-ink-soft">
              {hasFile
                ? allGroups.length > 0 && groups.size === 0
                  ? 'Vink minstens één unit aan.'
                  : 'Nog geen woordparen gevonden. Klik op "Kolommen zelf kiezen" en kies het woord en de vertaling.'
                : 'Hier zie je wat Woordwerk herkent.'}
            </p>
          ) : (
            <>
              <p className="mb-2 text-sm text-ink-soft">{words.length} woordparen gevonden.</p>
              <WordTable words={words.slice(0, 100)} langLeft={intoList?.langLeft ?? langLeft} langRight={intoList?.langRight ?? langRight} />
              {words.length > 100 && <p className="mt-2 text-sm text-ink-soft">En nog {words.length - 100} woorden.</p>}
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
