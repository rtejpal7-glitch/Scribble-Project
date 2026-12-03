import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { VoiceDocument } from '../../types/speech';
import { FLAG_TEXT, type ClinicalReport, type ClinicProfile, type ReportDiagnosis, type ReportMedicine } from '../../types/report';
import { emptyMedicine, emptyReport, reportToText, textHash } from '../../clinical/report';
import { clinicStore, useClinicProfile } from '../../clinical/clinicProfile';
import { useMedicineMatcher } from '../../clinical/medicineStore';
import { applyMedicineFix, normalize, type MedicineMatcher } from '../../clinical/medicineMatcher';
import { transcriptText } from '../../state/voiceText';
import type { ReportGenerator } from '../../hooks/useReportGenerator';
import type { ReportStage } from '../voice/RecordingStatus';
import { AutoTextarea } from '../editor/TextBlockEditor';
import { Spinner } from '../editor/RecognitionStatus';
import { AlertIcon, CheckIcon, ChevronLeftIcon, CopyIcon, PlusIcon, RefreshIcon, TrashIcon, XIcon } from '../common/icons';
import { formatDuration } from '../voice/MicrophoneControls';
import { printReport } from './ReportPrint';
import { createId } from '../../utils/id';
import { englishContentHash, HI, hindiOr, reportTextItems, sexInHindi } from '../../clinical/reportHindi';
import { IcdCodePicker, type IcdSearch } from './IcdCodePicker';
import { favouriteStore, mergeLines, missingMedicines, toReportMedicines, useFavourites } from '../../clinical/favourites';
import { StarIcon } from '../clinical/FavouritesDialog';

export interface ReportPanelProps {
  doc: VoiceDocument;
  generator: ReportGenerator;
  /** Speech still being transcribed (report would miss it). */
  pending: number;
  recording: boolean;
  stage: { stage: ReportStage; detail?: string };
  onChange(report: ClinicalReport | null): void;
  /** Shown on narrow screens where the report replaces the transcript. */
  onBack?(): void;
  onCopy(text: string): Promise<boolean>;
  /** ICD-11 search on the speech server (null when no server is set up). */
  icdSearch: IcdSearch | null;
  /** Language shown (and printed): kept by the editor so it survives layout changes. */
  lang: 'en' | 'hi';
  onLangChange(lang: 'en' | 'hi'): void;
  /** Translates report text (English) into Hindi; null when no speech server is set up. */
  translate: ((items: Record<string, string>, signal?: AbortSignal) => Promise<{ items: Record<string, string>; kept_english: string[]; model: string | null }>) | null;
  confirm(opts: { title: string; message: string; confirmLabel: string; destructive?: boolean }): Promise<boolean>;
}

const field = 'sheet-field w-full px-1.5 py-1 text-[14.5px] text-slate-900';
const area = `${field} speech-text resize-none leading-relaxed`;

function SheetSection({ title, hint, children, action, flash }: { title: string; hint?: string; children: ReactNode; action?: ReactNode; flash?: boolean }) {
  return (
    <section className={`mt-5 ${flash ? 'ink-in' : ''}`}>
      <div className="mb-1 flex items-baseline gap-2">
        <h3 className="font-serif text-[15px] font-semibold text-slate-900">{title}</h3>
        {hint && <span className="hidden text-[12px] text-slate-400 sm:inline">{hint}</span>}
        <div className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  );
}

function Flag({ children, tone = 'amber' }: { children: ReactNode; tone?: 'amber' | 'slate' }) {
  const cls = tone === 'slate' ? 'bg-slate-100 text-slate-600' : 'bg-amber-100 text-amber-900';
  return <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold ${cls}`}>{children}</span>;
}

/** Dictionary status of a medicine name: known, likely misspelt (with fixes), or unknown. */
function dictionaryStatus(matcher: MedicineMatcher, name: string) {
  if (!name.trim() || !matcher.size) return { known: true, issues: [] as ReturnType<MedicineMatcher['check']>, closest: [] as string[] };
  const issues = matcher.check(name);
  const words = normalize(name).split(' ');
  let known = false;
  for (let n = Math.min(3, words.length); n >= 1 && !known; n--)
    for (let i = 0; i + n <= words.length; i++) if (matcher.isKnown(words.slice(i, i + n).join(' '))) known = true;
  // Misheard names can be too far off for check(): offer the closest names instead.
  const closest = !known && !issues.length ? matcher.closest(name) : [];
  return { known, issues, closest };
}

const ADD_BTN = 'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12.5px] font-semibold text-blue-700 hover:bg-blue-50';

/** Section contents, to notice which parts a new draft changed. */
function sectionSignatures(r: ClinicalReport): Record<string, string> {
  return {
    patient: JSON.stringify(r.patient),
    complaints: r.complaints,
    history: r.history,
    examination: r.examination,
    diagnosis: r.diagnosis.map((d) => d.text).join('|'),
    medicines: r.medicines.map((m) => [m.name, m.strength, m.dose, m.frequency, m.timing, m.duration].join(',')).join('|'),
    investigations: r.investigations,
    advice: r.advice,
    followUp: r.followUp,
  };
}

function StatusPill({ stage }: { stage: ReportStage }) {
  const map: Record<ReportStage, { text: string; cls: string; dot: string }> = {
    writing: { text: 'Updating', cls: 'bg-blue-50 text-blue-800', dot: 'bg-blue-600 animate-pulse' },
    ready: { text: 'Up to date', cls: 'bg-emerald-50 text-emerald-800', dot: 'bg-emerald-500' },
    waiting: { text: 'Live', cls: 'bg-blue-50 text-blue-800', dot: 'bg-blue-500' },
    stale: { text: 'Not updated', cls: 'bg-amber-50 text-amber-900', dot: 'bg-amber-500' },
    error: { text: 'Paused', cls: 'bg-amber-50 text-amber-900', dot: 'bg-amber-500' },
    off: { text: 'Manual', cls: 'bg-slate-100 text-slate-600', dot: 'bg-slate-400' },
  };
  const m = map[stage];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-semibold ${m.cls}`} data-testid="report-status">
      <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} aria-hidden="true" />
      {m.text}
    </span>
  );
}

function Letterhead({ clinic }: { clinic: ClinicProfile }) {
  const setClinic = (patch: Partial<ClinicProfile>) => clinicStore.set({ ...clinic, ...patch });
  const small = 'sheet-field w-full px-1.5 py-0.5 text-[12.5px] text-slate-600';
  return (
    <header className="flex flex-col gap-3 border-b-2 border-slate-900 pb-3 sm:flex-row sm:justify-between" aria-label="Clinic and doctor details">
      <div className="min-w-0 sm:flex-[1.5]">
        <input className="sheet-field w-full px-1.5 py-0.5 font-serif text-[21px] font-semibold text-slate-900" value={clinic.clinicName} onChange={(e) => setClinic({ clinicName: e.target.value })} placeholder="Clinic name" aria-label="Clinic name" />
        <input className={small} value={clinic.address} onChange={(e) => setClinic({ address: e.target.value })} placeholder="Address" aria-label="Clinic address" />
        <input className={small} value={clinic.phone} onChange={(e) => setClinic({ phone: e.target.value })} placeholder="Phone" aria-label="Clinic phone" />
      </div>
      <div className="min-w-0 sm:flex-1 sm:text-right">
        <input className="sheet-field w-full px-1.5 py-0.5 font-serif text-[16px] font-semibold text-slate-900 sm:text-right" value={clinic.doctorName} onChange={(e) => setClinic({ doctorName: e.target.value })} placeholder="Dr. Your Name" aria-label="Doctor's name" />
        <input className={`${small} sm:text-right`} value={clinic.qualification} onChange={(e) => setClinic({ qualification: e.target.value })} placeholder="Qualification (e.g. MBBS, MD)" aria-label="Qualification" />
        <input className={`${small} sm:text-right`} value={clinic.registrationNo} onChange={(e) => setClinic({ registrationNo: e.target.value })} placeholder="Registration no." aria-label="Registration number" />
      </div>
    </header>
  );
}

export function ReportPanel(props: ReportPanelProps) {
  const { doc, generator, stage } = props;
  const report = doc.report ?? null;
  const clinic = useClinicProfile();
  const matcher = useMedicineMatcher();
  const [copied, setCopied] = useState(false);
  const [openInstr, setOpenInstr] = useState<Set<string>>(new Set());
  useFavourites(); // re-render when usuals change
  const [favNote, setFavNote] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState(0);
  const { lang } = props;
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const translateAbort = useRef<AbortController | null>(null);
  const latestReport = useRef(report);
  latestReport.current = report;
  useEffect(() => () => translateAbort.current?.abort(), []);
  const hindiStale = !!report?.hindi && report.hindi.forHash !== englishContentHash(report);

  // The Hindi copy is made from the English report; it never changes the English.
  const translateNow = async () => {
    if (!report || !props.translate) return;
    translateAbort.current?.abort();
    const ctrl = new AbortController();
    translateAbort.current = ctrl;
    setTranslating(true);
    setTranslateError(null);
    try {
      const source = report;
      const res = await props.translate(reportTextItems(source), ctrl.signal);
      // A newer draft arrived meanwhile: keep it; its Hindi copy can be made next.
      if (latestReport.current !== source) return;
      props.onChange({
        ...source,
        hindi: { forHash: englishContentHash(source), translatedAt: Date.now(), model: res.model, items: res.items, keptEnglish: res.kept_english },
      });
    } catch (e) {
      if (!ctrl.signal.aborted) setTranslateError(e instanceof Error ? e.message : String(e));
    } finally {
      if (translateAbort.current === ctrl) setTranslating(false);
    }
  };
  const showLanguage = (next: 'en' | 'hi') => {
    props.onLangChange(next);
    if (next === 'hi' && report && !report.hindi && !translating) void translateNow();
  };
  const setHindiItem = (key: string, value: string) =>
    report?.hindi && props.onChange({ ...report, hindi: { ...report.hindi, items: { ...report.hindi.items, [key]: value } } });

  const transcript = useMemo(() => transcriptText(doc.segments.filter((s) => s.status === 'final')), [doc.segments]);
  const stale = !!report?.transcriptHash && report.transcriptHash !== textHash(transcript);
  const generating = generator.status === 'generating';
  const canGenerate = !generator.unavailableReason && !!transcript.trim() && !generating;

  // "Ink in" the sections a new draft changed (only for drafts, not the doctor's own typing).
  const prevSig = useRef<Record<string, string> | null>(report ? sectionSignatures(report) : null);
  const prevGen = useRef<number | null>(report?.generatedAt ?? null);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const flashTimers = useRef<number[]>([]);
  useEffect(() => () => flashTimers.current.forEach(clearTimeout), []);
  useEffect(() => {
    const sig = report ? sectionSignatures(report) : null;
    const gen = report?.generatedAt ?? null;
    const before = prevSig.current;
    const isNewDraft = !!report && gen !== null && gen !== prevGen.current;
    prevSig.current = sig;
    prevGen.current = gen;
    if (!isNewDraft || !sig) return;
    const changed = new Set(Object.keys(sig).filter((k) => sig[k] && (!before || sig[k] !== before[k])));
    if (!changed.size) return;
    // Remove the class first so the animation restarts for sections that changed again.
    flashTimers.current.forEach(clearTimeout);
    setFlash(new Set());
    flashTimers.current = [window.setTimeout(() => setFlash(changed), 30), window.setTimeout(() => setFlash(new Set()), 2000)];
  }, [report]);

  // Any change made here is the doctor's: live drafting stops so it never overwrites them.
  const set = (patch: Partial<ClinicalReport>) => report && props.onChange({ ...report, ...patch, edited: true });
  const setMed = (id: string, patch: Partial<ReportMedicine>) =>
    set({
      medicines: report!.medicines.map((m) => {
        if (m.id !== id) return m;
        const flags = m.flags.filter(
          (f) =>
            !(f === 'name-not-in-transcript' && patch.name !== undefined) &&
            !(f === 'number-not-in-transcript' && (patch.strength !== undefined || patch.duration !== undefined)),
        );
        return { ...m, ...patch, flags };
      }),
    });
  const setDx = (id: string, patch: Partial<ReportDiagnosis>) =>
    set({ diagnosis: report!.diagnosis.map((d) => (d.id === id ? { ...d, ...patch, flags: patch.text !== undefined ? [] : d.flags } : d)) });

  // "My usual": the doctor's own saved prescription for this diagnosis.
  const mainDx = report?.diagnosis.find((d) => d.text.trim()) ?? null;
  const usual = report ? (report.diagnosis.filter((d) => d.text.trim()).map((d) => favouriteStore.find(d)).find(Boolean) ?? null) : null;
  const usualMissing = usual && report ? missingMedicines(usual, report) : [];
  const flashNote = (text: string) => {
    setFavNote(text);
    setTimeout(() => setFavNote(null), 2600);
  };
  const saveUsual = async () => {
    if (!report || !mainDx) return;
    if (usual) {
      const ok = await props.confirm({
        title: 'Update your usual?',
        message: `Your usual for "${usual.label}" will be replaced with this prescription.`,
        confirmLabel: 'Update',
      });
      if (!ok) return;
    }
    const fav = favouriteStore.saveFrom(report, mainDx);
    flashNote(`Saved as your usual for ${fav.label}`);
  };
  const addUsual = (items: typeof usualMissing, all: boolean) => {
    if (!report || !usual) return;
    set({
      medicines: [...report.medicines.filter((m) => m.name.trim() || m.dose || m.frequency), ...toReportMedicines(items)],
      ...(all ? { investigations: mergeLines(report.investigations, usual.investigations), advice: mergeLines(report.advice, usual.advice) } : {}),
    });
    favouriteStore.markUsed(usual.id);
    setCelebrate((c) => c + 1);
  };

  const regenerate = async () => {
    if (report?.edited) {
      const ok = await props.confirm({
        title: 'Create the report again?',
        message: 'A new draft is made from the whole transcript. Your edits to this report are replaced (patient details you typed are kept).',
        confirmLabel: 'Create again',
      });
      if (!ok) return;
    }
    void generator.generate();
  };

  const flagCount = report
    ? report.medicines.reduce((n, m) => n + m.flags.length, 0) + report.diagnosis.reduce((n, d) => n + d.flags.length, 0) + report.unclear.length
    : 0;

  /* ------------------------------- toolbar ------------------------------- */
  const bar = (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b border-slate-200 bg-chrome px-2 sm:px-3">
      {props.onBack && (
        <button type="button" onClick={props.onBack} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-slate-600 hover:bg-slate-100">
          <ChevronLeftIcon size={16} /> Transcript
        </button>
      )}
      <h2 className="ml-1 text-[14px] font-semibold text-slate-900">Report</h2>
      <span className="ml-1.5">
        <StatusPill stage={stage.stage} />
      </span>
      <div className="flex-1" />
      {report && (
        <div role="radiogroup" aria-label="Report language" className="mr-1 inline-flex rounded-lg bg-slate-100 p-0.5 text-[12.5px] font-semibold">
          {(
            [
              ['en', 'English'],
              ['hi', 'हिन्दी'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={lang === id}
              aria-label={id === 'hi' ? 'Report in Hindi' : 'Report in English'}
              data-testid={`lang-${id}`}
              onClick={() => showLanguage(id)}
              className={`h-7 rounded-md px-2.5 ${lang === id ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgb(23_32_54/0.12)]' : 'text-slate-500 hover:text-slate-900'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {report && (
        <>
          <button
            type="button"
            onClick={() => void regenerate()}
            disabled={!canGenerate}
            title={generator.unavailableReason ?? 'Make a fresh draft from the whole transcript'}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <RefreshIcon size={15} /> <span className="hidden xl:inline">Create again</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const ok = await props.onCopy(reportToText(report, clinic));
              setCopied(ok);
              setTimeout(() => setCopied(false), 1800);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-semibold text-slate-600 hover:bg-slate-100"
          >
            {copied ? <CheckIcon size={15} className="text-emerald-600" /> : <CopyIcon size={15} />}
            <span className="hidden xl:inline">{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button type="button" onClick={printReport} className="btn-primary ml-1 h-8 px-3 text-[12.5px]" data-testid="print-report">
            Print / PDF
          </button>
          <button
            type="button"
            aria-label="Delete report"
            title="Delete report"
            onClick={async () => {
              const ok = await props.confirm({
                title: 'Delete this report?',
                message: 'The report is removed from this consultation. The transcript is kept.',
                confirmLabel: 'Delete report',
                destructive: true,
              });
              if (ok) props.onChange(null);
            }}
            className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
          >
            <TrashIcon size={16} />
          </button>
        </>
      )}
    </div>
  );

  /* ------------------------------- notices ------------------------------- */
  const notices = (
    <div className="mx-auto mb-3 max-w-[780px] space-y-2 empty:hidden">
      {generating && !generator.auto && (
        <div className="flex items-center gap-2 rounded-xl bg-blue-50 px-3 py-2 text-[13px] text-blue-900" role="status">
          <Spinner />
          <span className="flex-1">
            Writing the report on your computer… {formatDuration(generator.elapsedMs)}
            <span className="block text-[12px] text-blue-800/80">Usually 20–60 seconds; the first one after starting can take longer.</span>
          </span>
          <button type="button" className="btn-secondary h-8 px-3 text-[12.5px]" onClick={generator.cancel}>
            Cancel
          </button>
        </div>
      )}
      {generator.status === 'error' && generator.message && (
        <div role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 px-3 py-2 text-[13px] text-red-800">
          <AlertIcon size={15} className="mt-0.5 shrink-0" />
          <span className="flex-1">
            Couldn't {generator.auto ? 'update' : 'create'} the report: {generator.message}
            {generator.auto && <span className="block text-[12px]">Live updates are paused. Use Create again to retry.</span>}
          </span>
          <button aria-label="Dismiss" onClick={generator.clearMessage}>
            <XIcon size={14} />
          </button>
        </div>
      )}
      {report && lang === 'hi' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-blue-50 px-3 py-2 text-[12.5px] text-blue-950" data-testid="hindi-note">
          {translating ? (
            <>
              <Spinner /> <span className="flex-1">Translating the report into Hindi on your computer…</span>
            </>
          ) : translateError ? (
            <span className="flex-1 text-red-800">Couldn't translate: {translateError}</span>
          ) : hindiStale ? (
            <span className="flex-1">The English report changed after this translation. Translate again to update the Hindi copy (your Hindi edits are replaced).</span>
          ) : (
            <span className="flex-1">
              Hindi copy for the patient, translated by the local AI model from the English report. Medicine names and numbers stay as written. Check it before printing; edit the English report to change the medicines.
            </span>
          )}
          {!translating && props.translate && (translateError || hindiStale || !report.hindi) && (
            <button type="button" className="btn-secondary h-7 px-2.5 text-[12px]" onClick={() => void translateNow()}>
              {report.hindi ? 'Translate again' : 'Translate'}
            </button>
          )}
          {!props.translate && <span className="text-[12px]">Needs the speech server (voice settings).</span>}
        </div>
      )}
      {report && stale && report.edited && !generating && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[12.5px] text-amber-950">
          <span className="flex-1">More was said after you edited this report, so it isn't updating by itself. Create it again to include everything.</span>
          <button type="button" className="btn-secondary h-7 px-2.5 text-[12px]" onClick={() => void regenerate()} disabled={!canGenerate}>
            Create again
          </button>
        </div>
      )}
      {report && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-white px-3.5 py-2.5 ring-1 ring-slate-200 ring-inset">
          <label className="flex cursor-pointer items-center gap-2.5 text-[13px] font-semibold text-slate-800">
            <input type="checkbox" className="peer sr-only" checked={report.reviewed} onChange={(e) => set({ reviewed: e.target.checked })} data-testid="reviewed" />
            <span className="relative h-5 w-9 rounded-full bg-slate-300 transition-colors peer-checked:bg-emerald-500 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-500 after:absolute after:top-0.5 after:left-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow-sm after:transition-transform peer-checked:after:translate-x-4" aria-hidden="true" />
            Reviewed by doctor
          </label>
          <span className="text-[12.5px] text-slate-500">
            {report.reviewed
              ? 'Prints without the draft mark.'
              : flagCount > 0
                ? `${flagCount} highlighted item${flagCount === 1 ? '' : 's'} to check. Prints marked "Draft" until reviewed.`
                : 'Check it against what was said. Prints marked "Draft" until reviewed.'}
          </span>
        </div>
      )}
      {report && report.unclear.length > 0 && (
        <div className="rounded-xl bg-amber-50 px-3.5 py-2.5">
          <div className="text-[13px] font-semibold text-amber-950">Please check: things said that may be missing, misheard or unclear</div>
          <ul className="mt-1 space-y-1">
            {report.unclear.map((u, i) => (
              <li key={i} className="flex items-start gap-2 text-[13px] text-amber-950">
                <AlertIcon size={14} className="mt-0.5 shrink-0 text-amber-600" />
                <span className="speech-text flex-1">{u}</span>
                <button aria-label="Mark as checked" title="Done" className="text-amber-700/60 hover:text-amber-900" onClick={() => set({ unclear: report.unclear.filter((_, j) => j !== i) })}>
                  <XIcon size={14} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  /* -------------------------------- sheet -------------------------------- */
  const emptyBody = (
    <div className="py-10 text-center">
      {generating ? (
        <>
          <div className="mx-auto max-w-sm space-y-2.5" aria-hidden="true">
            {[86, 64, 92, 48, 75].map((w, i) => (
              <div key={i} className="h-2.5 animate-pulse rounded-full bg-slate-100" style={{ width: `${w}%` }} />
            ))}
          </div>
          <p className="mt-6 inline-flex items-center gap-2 text-[14px] font-semibold text-slate-700">
            <Spinner /> Writing the first draft… {formatDuration(generator.elapsedMs)}
          </p>
        </>
      ) : generator.unavailableReason ? (
        <p className="mx-auto max-w-sm text-[14px] leading-relaxed text-slate-500">{generator.unavailableReason}</p>
      ) : (
        <>
          <p className="font-serif text-[19px] font-semibold text-slate-900">
            {generator.liveEnabled ? 'The prescription writes itself as you speak' : 'Turn the consultation into a prescription'}
          </p>
          <p className="mx-auto mt-2 max-w-[26rem] text-[14px] leading-relaxed text-slate-500">
            {generator.liveEnabled
              ? props.recording
                ? 'Keep talking. After a few sentences the first draft appears here and keeps updating.'
                : 'Start recording. After a few sentences the first draft appears here, then updates while you talk.'
              : 'Record the consultation, then create the report from the transcript.'}{' '}
            Nothing is added that wasn't said, and anything uncertain is highlighted for you.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button type="button" className={generator.liveEnabled ? 'btn-secondary' : 'btn-primary'} disabled={!canGenerate} onClick={() => void generator.generate()} data-testid="create-report">
              Create report now
            </button>
            <button type="button" className="btn-secondary" onClick={() => props.onChange({ ...emptyReport(), edited: true })}>
              Write it by hand
            </button>
          </div>
        </>
      )}
    </div>
  );

  const body = report && (
    <>
      <div className={`mt-4 grid grid-cols-2 gap-x-3 gap-y-1 border-b border-sheet-rule pb-3 sm:grid-cols-[2.2fr_0.8fr_1fr_1.2fr] ${flash.has('patient') ? 'ink-in' : ''}`}>
        {(
          [
            ['Patient', 'name', 'Patient name'],
            ['Age', 'age', ''],
            ['Sex', 'sex', ''],
          ] as const
        ).map(([label, key, ph]) => (
          <label key={key} className="block">
            <span className="block px-1.5 text-[12px] text-slate-400">{label}</span>
            <input
              className={`${field} font-semibold`}
              list={key === 'sex' ? 'report-sex' : undefined}
              value={report.patient[key]}
              placeholder={ph}
              onChange={(e) => set({ patient: { ...report.patient, [key]: e.target.value } })}
              data-testid={key === 'name' ? 'patient-name' : undefined}
            />
          </label>
        ))}
        <datalist id="report-sex">
          <option value="Male" />
          <option value="Female" />
          <option value="Other" />
        </datalist>
        <label className="block">
          <span className="block px-1.5 text-[12px] text-slate-400">Date</span>
          <input type="date" className={field} value={report.visitDate} onChange={(e) => set({ visitDate: e.target.value })} />
        </label>
      </div>

      <SheetSection title="Chief complaints" hint="one per line" flash={flash.has('complaints')}>
        <AutoTextarea value={report.complaints} onChange={(v) => set({ complaints: v })} className={area} aria-label="Chief complaints" placeholder="e.g. Itching (2 weeks)" />
      </SheetSection>
      <div className="grid gap-x-6 md:grid-cols-2">
        <SheetSection title="History" flash={flash.has('history')}>
          <AutoTextarea value={report.history} onChange={(v) => set({ history: v })} className={area} aria-label="History" placeholder="Not mentioned" />
        </SheetSection>
        <SheetSection title="Examination" flash={flash.has('examination')}>
          <AutoTextarea value={report.examination} onChange={(v) => set({ examination: v })} className={area} aria-label="Examination" placeholder="Not mentioned" />
        </SheetSection>
      </div>

      <SheetSection
        title="Diagnosis"
        flash={flash.has('diagnosis')}
        action={
          <button type="button" className={ADD_BTN} onClick={() => set({ diagnosis: [...report.diagnosis, { id: createId('d_'), text: '', source: '', flags: [] }] })}>
            <PlusIcon size={14} /> Add
          </button>
        }
      >
        {report.diagnosis.length === 0 && <p className="px-1.5 text-[14px] text-slate-300">Not stated yet</p>}
        {report.diagnosis.map((d) => (
          <div key={d.id} className={d.flags.length ? 'border-l-2 border-amber-400 pl-1.5' : ''}>
            <div className="group flex items-center gap-1">
              <input className={`${field} font-semibold`} value={d.text} onChange={(e) => setDx(d.id, { text: e.target.value })} aria-label="Diagnosis" />
              <button aria-label="Remove diagnosis" className="rounded p-1 text-slate-300 hover:bg-red-50 hover:text-red-600" onClick={() => set({ diagnosis: report.diagnosis.filter((x) => x.id !== d.id) })}>
                <XIcon size={14} />
              </button>
            </div>
            <ItemNotes source={d.source} flags={d.flags.map((f) => FLAG_TEXT[f])} />
            {/* Confirming a code doesn't change what was said, so live updates continue. */}
            <IcdCodePicker
              text={d.text}
              value={d.icd}
              search={props.icdSearch}
              onChange={(icd) => props.onChange({ ...report, diagnosis: report.diagnosis.map((x) => (x.id === d.id ? { ...x, icd } : x)) })}
            />
          </div>
        ))}
      </SheetSection>

      <section className={`mt-6 ${flash.has('medicines') ? 'ink-in' : ''}`}>
        <div className="flex items-end gap-2 border-b border-sheet-rule pb-1">
          <span className="font-serif text-[30px] leading-none font-semibold text-slate-900" aria-label="Prescription" style={{ fontFamily: "Lora, 'Segoe UI Symbol', 'Apple Symbols', Georgia, serif" }}>
            ℞
          </span>
          <div className="flex-1" />
          {mainDx && report.medicines.some((m) => m.name.trim()) && (
            <button type="button" className={`${ADD_BTN} text-amber-700 hover:bg-amber-50`} onClick={() => void saveUsual()} data-testid="save-usual" title={`Offer this prescription next time for ${mainDx.text}`}>
              <StarIcon size={14} filled={!!usual} /> {usual ? 'Update my usual' : 'Save as my usual'}
            </button>
          )}
          <button type="button" className={ADD_BTN} onClick={() => set({ medicines: [...report.medicines, emptyMedicine()] })} data-testid="add-medicine">
            <PlusIcon size={14} /> Add medicine
          </button>
        </div>
        {favNote && (
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-[12.5px] font-semibold text-amber-900" role="status">
            <StarIcon size={13} filled /> {favNote}
          </p>
        )}
        {usual && usualMissing.length > 0 && (
          <div className="usual-card relative mt-3 overflow-hidden rounded-2xl px-4 py-3" data-testid="usual-card">
            {celebrate > 0 && <span key={celebrate} className="sparkle-burst" aria-hidden="true" />}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-amber-500">
                <StarIcon size={16} filled />
              </span>
              <span className="text-[13.5px] font-bold text-slate-900">Your usual for {usual.label}</span>
              {usual.icd && <span className="rounded-full bg-white/70 px-1.5 py-0.5 text-[11px] font-bold text-emerald-800">ICD-11 {usual.icd.code}</span>}
              <div className="flex-1" />
              <button type="button" className="btn-primary h-8 rounded-full px-3.5 text-[12.5px]" onClick={() => addUsual(usualMissing, true)} data-testid="usual-add-all">
                Add all
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {usualMissing.map((m) => (
                <button
                  key={m.name}
                  type="button"
                  onClick={() => addUsual([m], false)}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[12.5px] text-slate-700 shadow-[0_1px_2px_rgb(0_0_0/0.06)] ring-1 ring-amber-200 transition ring-inset hover:ring-amber-400 active:scale-[0.97]"
                  title="Add this medicine"
                >
                  <PlusIcon size={12} />
                  <b className="font-semibold text-slate-900">{[m.name, m.strength].filter(Boolean).join(' ')}</b>
                  <span className="text-slate-500">{[m.frequency, m.duration].filter(Boolean).join(', ')}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {report.medicines.length === 0 && <p className="mt-2 px-1.5 text-[14px] text-slate-300">No medicines yet</p>}
        <ol>
          {report.medicines.map((m, i) => {
            const dict = dictionaryStatus(matcher, m.name);
            const flagged = m.flags.length > 0 || dict.issues.length > 0 || dict.closest.length > 0;
            // Empty fields show a dash, never an example value: a placeholder must not read like a dose.
            const cell = (label: string, key: keyof ReportMedicine, extra = '') => (
              <label className={`block min-w-0 ${extra}`}>
                <span className="block px-1.5 text-[11.5px] text-slate-400">{label}</span>
                <input className={`${field} text-[13.5px]`} value={m[key] as string} placeholder="—" onChange={(e) => setMed(m.id, { [key]: e.target.value })} aria-label={label} />
              </label>
            );
            return (
              <li key={m.id} className={`border-b border-sheet-rule py-2.5 ${flagged ? 'border-l-[3px] border-l-amber-400 pl-2' : ''}`} data-testid="medicine">
                <div className="flex items-center gap-1.5">
                  <span className="w-5 shrink-0 text-right text-[13px] font-semibold text-slate-400 tabular-nums">{i + 1}.</span>
                  <input className={`${field} text-[15px] font-semibold`} value={m.name} onChange={(e) => setMed(m.id, { name: e.target.value })} aria-label="Medicine name" placeholder="Medicine" />
                  <input className={`${field} max-w-[7.5rem] text-[14px]`} value={m.strength} onChange={(e) => setMed(m.id, { strength: e.target.value })} aria-label="Strength" placeholder="strength" />
                  <button aria-label="Remove medicine" className="rounded p-1 text-slate-300 hover:bg-red-50 hover:text-red-600" onClick={() => set({ medicines: report.medicines.filter((x) => x.id !== m.id) })}>
                    <XIcon size={14} />
                  </button>
                </div>
                <div className="mt-0.5 grid grid-cols-2 gap-x-2 pl-6 sm:grid-cols-5">
                  {cell('Dose', 'dose')}
                  {cell('How often', 'frequency')}
                  {cell('When', 'timing')}
                  {cell('How long', 'duration')}
                  {cell('Route', 'route')}
                </div>
                <div className="pl-6">
                  {m.instructions || openInstr.has(m.id) ? (
                    cell('Instructions', 'instructions', 'mt-0.5')
                  ) : (
                    <button type="button" className="mt-0.5 px-1.5 text-[12px] font-semibold text-slate-400 hover:text-blue-700" onClick={() => setOpenInstr((o) => new Set(o).add(m.id))}>
                      + Instructions
                    </button>
                  )}
                </div>
                <div className="pl-6">
                  <ItemNotes
                    source={m.source}
                    flags={m.flags.map((f) => FLAG_TEXT[f])}
                    fromUsual={m.origin === 'favourite'}
                    extra={
                      dict.issues.length > 0 ? (
                        <Flag>
                          Not in medicine dictionary. Did you mean{' '}
                          {dict.issues[0].suggestions.map((s, k) => (
                            <button key={s} type="button" className="underline decoration-dotted hover:text-amber-700" onClick={() => setMed(m.id, { name: applyMedicineFix(m.name, dict.issues[0], s) })}>
                              {s}
                              {k < dict.issues[0].suggestions.length - 1 ? ',' : ''}
                            </button>
                          ))}
                          ?
                        </Flag>
                      ) : dict.closest.length > 0 ? (
                        <Flag>
                          Not in medicine dictionary. Did you mean{' '}
                          {dict.closest.map((s, k) => (
                            <button key={s} type="button" className="underline decoration-dotted hover:text-amber-700" onClick={() => setMed(m.id, { name: s })}>
                              {s}
                              {k < dict.closest.length - 1 ? ',' : ''}
                            </button>
                          ))}
                          ?
                        </Flag>
                      ) : m.name.trim() && !dict.known ? (
                        <Flag tone="slate">Not in your medicine dictionary</Flag>
                      ) : null
                    }
                  />
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="grid gap-x-6 md:grid-cols-2">
        <SheetSection title="Investigations" hint="one per line" flash={flash.has('investigations')}>
          <AutoTextarea value={report.investigations} onChange={(v) => set({ investigations: v })} className={area} aria-label="Investigations" placeholder="None" />
        </SheetSection>
        <SheetSection title="Advice" hint="one per line" flash={flash.has('advice')}>
          <AutoTextarea value={report.advice} onChange={(v) => set({ advice: v })} className={area} aria-label="Advice" placeholder="None" />
        </SheetSection>
      </div>
      <SheetSection title="Follow-up" flash={flash.has('followUp')}>
        <input className={field} value={report.followUp} onChange={(e) => set({ followUp: e.target.value })} placeholder="e.g. After 2 weeks" aria-label="Follow-up" />
      </SheetSection>

      <div className="mt-10 flex justify-end">
        <div className="w-52 border-t border-slate-400 pt-1 text-right text-[12px] text-slate-500">{clinic.doctorName ? `${clinic.doctorName}` : "Doctor's signature"}</div>
      </div>
      {report.generatedAt && (
        <p className="mt-6 text-[11.5px] text-slate-400">
          Drafted by a local AI model{report.model ? ` (${report.model})` : ''} from the {report.mode === 'conversation' ? 'recorded conversation' : 'dictation'}. It only organises what was said; check every item before use.
        </p>
      )}
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      {bar}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-6 sm:py-6" data-testid="report">
        {notices}
        <article className="relative mx-auto max-w-[780px] rounded-[14px] bg-sheet px-5 py-6 shadow-[var(--shadow-sheet)] sm:px-10 sm:py-9">
          {report && !report.reviewed && (
            <span className="absolute -top-3 right-8 rotate-[-4deg] rounded-md border-2 border-dashed border-amber-400 bg-sheet px-2 py-0.5 text-[11px] font-bold tracking-wide text-amber-600">DRAFT</span>
          )}
          {report?.reviewed && (
            <span className="stamp pointer-events-none absolute -top-5 right-8 z-10 bg-sheet/80 px-2.5 py-1 text-center text-emerald-600" data-testid="reviewed-stamp">
              <span className="block text-[15px] leading-none font-black tracking-[0.12em]">REVIEWED</span>
              <span className="block text-[10px] font-bold tracking-wide">
                ✓ {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}
              </span>
            </span>
          )}
          <Letterhead clinic={clinic} />
          {report ? (lang === 'hi' && report.hindi ? <HindiBody report={report} onItem={setHindiItem} /> : lang === 'hi' ? <div className="py-10 text-center text-[14px] text-slate-500">{translating ? 'Translating…' : 'No Hindi copy yet.'}</div> : body) : emptyBody}
        </article>
        {props.pending > 0 && !props.recording && (
          <p className="mx-auto mt-3 max-w-[780px] text-[12.5px] text-slate-500">Some speech is still being transcribed; the report updates when it's done.</p>
        )}
        <div className="h-6" />
      </div>
    </div>
  );
}

function ItemNotes({ source, flags, extra, fromUsual }: { source: string; flags: string[]; extra?: ReactNode; fromUsual?: boolean }) {
  if (!source && !flags.length && !extra && !fromUsual) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 px-1.5 text-[12px]">
      {fromUsual && (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11.5px] font-semibold text-amber-900">
          <StarIcon size={11} filled /> From your usual
        </span>
      )}
      {flags.map((f) => (
        <Flag key={f}>
          <AlertIcon size={12} /> {f}
        </Flag>
      ))}
      {extra}
      {source && (
        <span className="speech-text text-slate-400" title="Words in the transcript this came from">
          Heard: “{source}”
        </span>
      )}
    </div>
  );
}

/** Hindi copy of the report: same layout, text from report.hindi (falls back to English). */
function HindiBody({ report, onItem }: { report: ClinicalReport; onItem(key: string, value: string): void }) {
  const kept = new Set(report.hindi?.keptEnglish ?? []);
  const t = (key: string, english: string, cls = '') => (
    <div key={key}>
      <AutoTextarea value={hindiOr(report, key, english)} onChange={(v) => onItem(key, v)} className={`${area} ${cls}`} aria-label={key} />
      {kept.has(key) && (
        <div className="px-1.5">
          <Flag>
            <AlertIcon size={12} /> Kept in English: the translation changed a number
          </Flag>
        </div>
      )}
    </div>
  );
  const list = (prefix: string, text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean).map((l, i) => t(`${prefix}.${i}`, l));
  const p = report.patient;
  return (
    <div className="speech-text" lang="hi">
      <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-1 border-b border-sheet-rule pb-3 text-[14.5px] sm:grid-cols-[2.2fr_0.8fr_1fr_1.2fr]">
        {(
          [
            [HI.patient, p.name],
            [HI.age, p.age],
            [HI.sex, sexInHindi(p.sex)],
            [HI.date, new Date(`${report.visitDate}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="px-1.5">
            <span className="block text-[12px] text-slate-400">{label}</span>
            <span className="font-semibold text-slate-900">{value || '—'}</span>
          </div>
        ))}
      </div>
      {report.complaints.trim() && <SheetSection title={HI.complaints}>{list('complaints', report.complaints)}</SheetSection>}
      {report.history.trim() && <SheetSection title={HI.history}>{t('history', report.history)}</SheetSection>}
      {report.examination.trim() && <SheetSection title={HI.examination}>{t('examination', report.examination)}</SheetSection>}
      {report.diagnosis.some((d) => d.text.trim()) && (
        <SheetSection title={HI.diagnosis}>{report.diagnosis.filter((d) => d.text.trim()).map((d) => t(`diagnosis.${d.id}`, d.text, 'font-semibold'))}</SheetSection>
      )}
      {report.medicines.some((m) => m.name.trim()) && (
        <section className="mt-6">
          <div className="border-b border-sheet-rule pb-1 font-serif text-[30px] leading-none font-semibold text-slate-900" style={{ fontFamily: "Lora, 'Segoe UI Symbol', 'Apple Symbols', Georgia, serif" }}>
            ℞
          </div>
          <ol>
            {report.medicines
              .filter((m) => m.name.trim())
              .map((m, i) => (
                <li key={m.id} className="border-b border-sheet-rule py-2.5">
                  <div className="flex items-baseline gap-2 px-1.5">
                    <span className="w-5 text-right text-[13px] font-semibold text-slate-400">{i + 1}.</span>
                    <span className="text-[15px] font-semibold text-slate-900">{[m.name, m.strength].filter(Boolean).join(' ')}</span>
                  </div>
                  <div className="mt-0.5 grid grid-cols-2 gap-x-2 pl-6 sm:grid-cols-5">
                    {(['dose', 'frequency', 'timing', 'duration', 'route'] as const).map((f) => (
                      <label key={f} className="block min-w-0">
                        <span className="block px-1.5 text-[11.5px] text-slate-400">{HI[f]}</span>
                        {m[f] ? t(`med.${m.id}.${f}`, m[f], 'text-[13.5px]') : <span className="block px-1.5 py-1 text-[13.5px] text-slate-300">—</span>}
                      </label>
                    ))}
                  </div>
                  {m.instructions && (
                    <div className="pl-6">
                      <span className="block px-1.5 text-[11.5px] text-slate-400">{HI.instructions}</span>
                      {t(`med.${m.id}.instructions`, m.instructions, 'text-[13.5px]')}
                    </div>
                  )}
                </li>
              ))}
          </ol>
        </section>
      )}
      {report.investigations.trim() && <SheetSection title={HI.investigations}>{list('investigations', report.investigations)}</SheetSection>}
      {report.advice.trim() && <SheetSection title={HI.advice}>{list('advice', report.advice)}</SheetSection>}
      {report.followUp.trim() && <SheetSection title={HI.followUp}>{t('followUp', report.followUp)}</SheetSection>}
    </div>
  );
}
