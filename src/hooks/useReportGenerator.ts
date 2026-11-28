import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type RefObject } from 'react';
import type { VoiceAction, VoiceState } from '../state/voiceReducer';
import type { SpeechSettings } from '../recognition/speech/speechSettings';
import { SpeechServerClient } from '../recognition/speech/SpeechServerClient';
import { SpeechError, type VoiceDocument } from '../types/speech';
import { transcriptText } from '../state/voiceText';
import { reportFromServer, textHash } from '../clinical/report';
import { medicineStore } from '../clinical/medicineStore';

export type ReportGenStatus = 'idle' | 'generating' | 'error';

export interface ReportGenerator {
  status: ReportGenStatus;
  /** The current run was started automatically (live report). */
  auto: boolean;
  message: string | null;
  elapsedMs: number;
  /** Why reports can't be generated with the current settings (null = they can). */
  unavailableReason: string | null;
  /** Live drafting is switched on and able to run. */
  liveEnabled: boolean;
  /** Enough has been said for a first draft. */
  enoughSpeech: boolean;
  generate(): Promise<void>;
  cancel(): void;
  clearMessage(): void;
}

/** Words needed before the first automatic draft. */
const MIN_WORDS = 12;
/** While recording, at most one automatic draft per this interval. */
const LIVE_INTERVAL_MS = 20000;
/** Quiet time after new text before drafting while recording / after stopping. */
const LIVE_SETTLE_MS = 4000;
const STOPPED_SETTLE_MS = 1200;

/**
 * Drafts the consultation report on the speech server's local language model.
 *
 * Live mode: while the consultation is recorded, the draft is refreshed every
 * so often from everything said so far (dictation or doctor-patient
 * conversation), and once more when recording stops. Automatic drafts stop as
 * soon as the doctor edits the report, so their edits are never overwritten;
 * "Create again" stays available for a manual refresh.
 */
export function useReportGenerator(
  stateRef: RefObject<VoiceState>,
  dispatch: Dispatch<VoiceAction>,
  settings: SpeechSettings,
  doc: VoiceDocument | null,
  live: { recording: boolean; pending: number },
): ReportGenerator {
  const [status, setStatus] = useState<ReportGenStatus>('idle');
  const [auto, setAuto] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // After an automatic run fails, wait for a manual run (or settings change) before trying again.
  const [autoBlocked, setAutoBlocked] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const lastRun = useRef(0);

  const unavailableReason =
    !settings.serverUrl.trim() || !settings.serverToken.trim()
      ? 'Reports are written by the local language model on your self-hosted speech server. Enter its address and access token in voice settings.'
      : null;

  const segments = doc?.segments;
  const finalText = useMemo(() => (segments ? transcriptText(segments.filter((s) => s.status === 'final')) : ''), [segments]);
  const hash = useMemo(() => textHash(finalText), [finalText]);
  const words = useMemo(() => finalText.split(/\s+/).filter(Boolean).length, [finalText]);

  useEffect(() => setAutoBlocked(false), [settings.serverUrl, settings.serverToken, settings.liveReport, settings.consultationMode]);

  useEffect(() => {
    if (status !== 'generating') return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [status]);
  useEffect(() => () => abort.current?.abort(), []);

  const run = useCallback(
    async (isAuto: boolean) => {
      const current = stateRef.current?.doc;
      if (!current || unavailableReason) return;
      const text = transcriptText(current.segments.filter((s) => s.status === 'final'));
      if (!text.trim()) {
        if (!isAuto) {
          setStatus('error');
          setMessage('The transcript is empty. Record the consultation first.');
        }
        return;
      }
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      lastRun.current = Date.now();
      setAuto(isAuto);
      setStatus('generating');
      setMessage(null);
      setStartedAt(Date.now());
      setNow(Date.now());
      if (!isAuto) setAutoBlocked(false);
      const mode = settings.consultationMode;
      try {
        const client = new SpeechServerClient(settings.serverUrl, settings.serverToken);
        const res = await client.report(current.language, text, { medicines: medicineStore.get().custom.slice(0, 300), signal: ctrl.signal, mode });
        const latest = stateRef.current?.doc;
        if (!latest || latest.id !== current.id) return;
        // The doctor started editing while an automatic draft was being written: keep their version.
        if (isAuto && latest.report?.edited) {
          setStatus('idle');
          return;
        }
        dispatch({ type: 'setReport', report: reportFromServer(res.report, { model: res.model, transcriptHash: textHash(text), mode }, latest.report) });
        setStatus('idle');
      } catch (e) {
        if (e instanceof SpeechError && e.kind === 'aborted') {
          setStatus('idle');
          return;
        }
        setStatus('error');
        setMessage(e instanceof Error ? e.message : String(e));
        setAutoBlocked(true); // no automatic retries until the doctor tries again or changes settings
      } finally {
        if (abort.current === ctrl) abort.current = null;
      }
    },
    [dispatch, settings.consultationMode, settings.serverToken, settings.serverUrl, stateRef, unavailableReason],
  );

  const liveEnabled = settings.liveReport && !unavailableReason && !autoBlocked;
  const report = doc?.report;
  const reportEdited = !!report?.edited;
  const reportHash = report?.transcriptHash ?? null;
  const reportMode = report ? (report.mode ?? 'dictation') : null;

  // Live drafting.
  useEffect(() => {
    if (!liveEnabled || status === 'generating') return;
    if (live.pending > 0 || words < MIN_WORDS) return; // let transcription catch up first (they share the GPU)
    if (reportEdited) return;
    if (reportHash === hash && reportMode === settings.consultationMode) return;
    const delay = live.recording ? Math.max(LIVE_SETTLE_MS, LIVE_INTERVAL_MS - (Date.now() - lastRun.current)) : STOPPED_SETTLE_MS;
    const t = setTimeout(() => void run(true), delay);
    return () => clearTimeout(t);
  }, [liveEnabled, status, live.pending, live.recording, words, reportEdited, reportHash, reportMode, hash, settings.consultationMode, run]);

  return {
    status,
    auto,
    message,
    elapsedMs: status === 'generating' && startedAt ? now - startedAt : 0,
    unavailableReason,
    liveEnabled,
    enoughSpeech: words >= MIN_WORDS,
    generate: () => run(false),
    cancel: () => abort.current?.abort(),
    clearMessage: () => {
      setMessage(null);
      if (status === 'error') setStatus('idle');
    },
  };
}
