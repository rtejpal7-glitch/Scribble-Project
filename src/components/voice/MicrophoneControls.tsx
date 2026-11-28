import type { RecorderPhase } from '../../hooks/useSpeechRecognition';
import { Spinner } from '../editor/RecognitionStatus';

interface Props {
  phase: RecorderPhase;
  elapsedMs: number;
  level: number;
  voiceActive: boolean;
  canPause: boolean;
  showLevel: boolean;
  disabled: boolean;
  onStart(): void;
  onPause(): void;
  onResume(): void;
  onStop(): void;
}

export function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

const MicGlyph = ({ size = 30 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
    <path d="M12 18v4" />
  </svg>
);

/** Large microphone button + start / pause / resume / stop, timer and input level. */
export function MicrophoneControls(p: Props) {
  const live = p.phase === 'recording' || p.phase === 'paused' || p.phase === 'finishing';
  const recording = p.phase === 'recording';
  const busy = p.phase === 'starting' || p.phase === 'finishing';
  // Level ring: grows with the voice while speech is detected.
  const ring = recording && p.voiceActive ? 1.06 + Math.min(1, p.level) * 0.28 : 1;
  return (
    <div className="flex flex-col items-center">
      <div className="relative flex h-[148px] w-[148px] items-center justify-center">
        {recording && <span className="live-ring absolute inset-[18px] rounded-full bg-red-500/25" aria-hidden="true" />}
        <span
          className={`absolute inset-[14px] rounded-full transition-transform duration-150 ${live ? 'bg-red-500/12' : 'bg-blue-500/10'}`}
          style={{ transform: `scale(${ring})` }}
          aria-hidden="true"
        />
        <button
          type="button"
          onClick={live ? p.onStop : p.onStart}
          disabled={p.disabled || busy}
          aria-label={live ? 'Stop recording' : 'Start recording'}
          data-testid="mic"
          className={`relative flex h-[104px] w-[104px] items-center justify-center rounded-full text-white transition-[background-color,transform] focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-blue-400 active:scale-[0.97] disabled:opacity-60 ${
            live ? 'bg-red-600 shadow-[var(--shadow-orb-live)] hover:bg-red-700' : 'bg-blue-600 shadow-[var(--shadow-orb)] hover:bg-blue-700'
          }`}
        >
          {busy ? (
            <Spinner className="h-8 w-8 border-[3px]" />
          ) : live ? (
            <span className="block h-8 w-8 rounded-[7px] bg-white" aria-hidden="true" />
          ) : (
            <MicGlyph size={38} />
          )}
        </button>
      </div>

      <div className="mt-1 text-center">
        <div className="text-[28px] leading-none font-semibold tracking-[-0.02em] text-slate-900 tabular-nums" aria-label="Recording duration">
          {formatDuration(p.elapsedMs)}
        </div>
        <div className="mt-1.5 flex h-5 items-center justify-center gap-1.5 text-[13px] text-slate-500">
          {recording && <span className={`h-2 w-2 rounded-full bg-red-500 ${p.voiceActive ? '' : 'opacity-40'}`} aria-hidden="true" />}
          {p.phase === 'idle' && 'Tap to start the consultation'}
          {p.phase === 'starting' && 'Starting microphone…'}
          {p.phase === 'recording' && (p.voiceActive ? 'Hearing speech' : 'Listening')}
          {p.phase === 'paused' && 'Paused. Nothing is being recorded'}
          {p.phase === 'finishing' && 'Finishing transcription…'}
        </div>
      </div>

      {live && (
        <div className="mt-4 flex gap-2">
          {p.canPause &&
            (p.phase === 'paused' ? (
              <button type="button" className="btn-secondary" onClick={p.onResume}>
                Resume
              </button>
            ) : (
              <button type="button" className="btn-secondary" onClick={p.onPause} disabled={p.phase !== 'recording'}>
                Pause
              </button>
            ))}
          <button type="button" className="btn-danger" onClick={p.onStop} disabled={p.phase === 'finishing'}>
            Stop
          </button>
        </div>
      )}
      {!live && (
        <button type="button" className="btn-primary mt-4 px-5" onClick={p.onStart} disabled={p.disabled || p.phase === 'starting'}>
          Start recording
        </button>
      )}
      {p.showLevel && <span className="sr-only">{recording ? `Input level ${Math.round(p.level * 100)} percent` : ''}</span>}
    </div>
  );
}
