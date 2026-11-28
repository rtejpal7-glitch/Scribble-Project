import type { MicPermission, RecorderPhase } from '../../hooks/useSpeechRecognition';

export type ReportStage = 'off' | 'waiting' | 'writing' | 'ready' | 'stale' | 'error';

interface Props {
  phase: RecorderPhase;
  voiceActive: boolean;
  pending: number;
  interim: string;
  hasFinal: boolean;
  permission: MicPermission;
  /** Live report state (omit to hide the report step). */
  report?: { stage: ReportStage; detail?: string };
}

type StepState = 'off' | 'on' | 'done' | 'warn';

function Step({ label, detail, state, last }: { label: string; detail?: string; state: StepState; last?: boolean }) {
  return (
    <li className="relative flex gap-3 pb-3 last:pb-0">
      {!last && <span className="absolute top-5 bottom-0 left-[7px] w-px bg-slate-200" aria-hidden="true" />}
      <span
        className={`relative mt-[3px] flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full ${
          state === 'on'
            ? 'bg-blue-600'
            : state === 'done'
              ? 'bg-emerald-500'
              : state === 'warn'
                ? 'bg-amber-500'
                : 'bg-white ring-[1.5px] ring-slate-300 ring-inset'
        }`}
        aria-hidden="true"
      >
        {state === 'on' && <span className="h-[5px] w-[5px] animate-pulse rounded-full bg-white" />}
        {state === 'done' && (
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="4.5" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        )}
      </span>
      <span className="min-w-0">
        <span className={`block text-[13px] leading-5 ${state === 'off' ? 'text-slate-400' : 'font-semibold text-slate-800'}`}>{label}</span>
        {detail && <span className="block text-[12px] leading-snug text-slate-500">{detail}</span>}
      </span>
    </li>
  );
}

/**
 * Where the consultation is in the pipeline: audio captured → transcribed →
 * report drafted. Shown as a sequence so the doctor can see what's happening.
 */
export function RecordingStatus({ phase, voiceActive, pending, interim, hasFinal, permission, report }: Props) {
  const listening: StepState = phase === 'recording' ? 'on' : phase === 'paused' ? 'warn' : hasFinal ? 'done' : 'off';
  const transcribing: StepState = pending > 0 || phase === 'finishing' || interim ? 'on' : hasFinal ? 'done' : 'off';
  const reportState: StepState | null = !report
    ? null
    : report.stage === 'writing'
      ? 'on'
      : report.stage === 'ready'
        ? 'done'
        : report.stage === 'error' || report.stage === 'stale'
          ? 'warn'
          : 'off';
  const mic =
    permission === 'granted' ? 'Microphone allowed' : permission === 'denied' ? 'Microphone blocked in browser settings' : permission === 'prompt' ? 'The browser will ask for the microphone' : null;
  return (
    <div aria-live="polite">
      <ol>
        <Step
          label={phase === 'paused' ? 'Paused' : phase === 'recording' && voiceActive ? 'Listening: speech detected' : 'Listening'}
          detail={phase === 'idle' && !hasFinal ? mic ?? undefined : permission === 'denied' ? mic ?? undefined : undefined}
          state={listening}
        />
        <Step
          label={pending > 1 ? `Transcribing (${pending} parts waiting)` : 'Transcribing'}
          detail={interim ? 'Grey text is provisional' : undefined}
          state={transcribing}
          last={!report}
        />
        {report && reportState && (
          <Step
            label={
              report.stage === 'writing'
                ? 'Writing the report'
                : report.stage === 'ready'
                  ? 'Report up to date'
                  : report.stage === 'stale'
                    ? 'Report not updated'
                    : report.stage === 'error'
                      ? 'Report paused'
                      : 'Report'
            }
            detail={report.detail}
            state={reportState}
            last
          />
        )}
      </ol>
    </div>
  );
}
