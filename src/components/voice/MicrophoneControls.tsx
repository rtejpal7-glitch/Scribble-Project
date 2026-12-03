import { useEffect, useRef } from 'react';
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

const BARS = 44;

/** Colour of bar i: blends around the ring (violet -> aqua, or red -> orange while recording). */
function ringColour(i: number, live: boolean): string {
  const t = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / BARS);
  const [a, b] = live ? [[255, 77, 109], [255, 154, 61]] : [[108, 88, 250], [31, 200, 227]];
  const c = a.map((v, k) => Math.round(v + (b[k] - v) * t));
  return `rgb(${c[0]} ${c[1]} ${c[2]})`;
}

/**
 * Ring of bars around the microphone that moves with the voice. Drawn with
 * requestAnimationFrame straight to the SVG (no React re-render per frame).
 */
function AudioRing({ level, active, live }: { level: number; active: boolean; live: boolean }) {
  const lines = useRef<Array<SVGLineElement | null>>([]);
  const levelRef = useRef(level);
  levelRef.current = level;
  useEffect(() => {
    if (!active || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      lines.current.forEach((l) => l && l.setAttribute('y1', '-58'));
      return;
    }
    let raf = 0;
    let smooth = 0;
    const tick = (t: number) => {
      smooth += (Math.min(1, levelRef.current * 1.6) - smooth) * 0.25;
      lines.current.forEach((l, i) => {
        if (!l) return;
        const wave = 0.55 + 0.45 * Math.sin(t / 180 + i * 0.9) * Math.sin(t / 470 + i * 0.37);
        l.setAttribute('y1', String(-58 - (3 + smooth * 18 * wave)));
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return (
    <svg viewBox="-80 -80 160 160" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
      {/* Per-bar colours (a gradient doesn't render on zero-width lines). */}
      <g strokeWidth="2.6" strokeLinecap="round" opacity={active ? 0.95 : 0.4}>
        {Array.from({ length: BARS }, (_, i) => (
          <line
            key={i}
            ref={(el) => {
              lines.current[i] = el;
            }}
            x1="0"
            y1="-58"
            x2="0"
            y2="-61"
            stroke={ringColour(i, live)}
            transform={`rotate(${(360 / BARS) * i})`}
          />
        ))}
      </g>
    </svg>
  );
}

/** Large microphone button + start / pause / resume / stop, timer and input level. */
export function MicrophoneControls(p: Props) {
  const live = p.phase === 'recording' || p.phase === 'paused' || p.phase === 'finishing';
  const recording = p.phase === 'recording';
  const busy = p.phase === 'starting' || p.phase === 'finishing';
  return (
    <div className="flex flex-col items-center">
      <div className="relative flex h-[172px] w-[172px] items-center justify-center">
        <AudioRing level={p.voiceActive ? p.level : p.level * 0.4} active={recording} live={live} />
        {!live && <span className="brand-gradient orb-breathe absolute h-[118px] w-[118px] rounded-full opacity-25" aria-hidden="true" />}
        <button
          type="button"
          onClick={live ? p.onStop : p.onStart}
          disabled={p.disabled || busy}
          aria-label={live ? 'Stop recording' : 'Start recording'}
          data-testid="mic"
          className={`relative flex h-[108px] w-[108px] items-center justify-center rounded-full text-white transition-[transform,box-shadow] duration-200 focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-blue-400 hover:scale-[1.04] active:scale-[0.96] disabled:opacity-60 ${
            live ? 'live-gradient shadow-[var(--shadow-orb-live)]' : 'brand-gradient shadow-[var(--shadow-orb)]'
          }`}
        >
          <span className="absolute inset-[6px] rounded-full bg-white/10" aria-hidden="true" />
          {busy ? (
            <Spinner className="h-8 w-8 border-[3px]" />
          ) : live ? (
            <span className="relative block h-8 w-8 rounded-[8px] bg-white" aria-hidden="true" />
          ) : (
            <span className="relative">
              <MicGlyph size={40} />
            </span>
          )}
        </button>
      </div>

      <div className="mt-0.5 text-center">
        <div className={`text-[30px] leading-none font-bold tracking-[-0.02em] tabular-nums ${live ? 'text-slate-900' : 'brand-text'}`} aria-label="Recording duration">
          {formatDuration(p.elapsedMs)}
        </div>
        <div className="mt-2 flex h-5 items-center justify-center gap-1.5 text-[13px] font-medium text-slate-500">
          {recording && <span className={`h-2 w-2 rounded-full bg-red-500 ${p.voiceActive ? 'animate-pulse' : 'opacity-40'}`} aria-hidden="true" />}
          {p.phase === 'idle' && 'Tap to start the consultation'}
          {p.phase === 'starting' && 'Starting microphone…'}
          {p.phase === 'recording' && (p.voiceActive ? 'Hearing you' : 'Listening…')}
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
        <button type="button" className="btn-primary mt-4 px-6" onClick={p.onStart} disabled={p.disabled || p.phase === 'starting'}>
          Start recording
        </button>
      )}
      {p.showLevel && <span className="sr-only">{recording ? `Input level ${Math.round(p.level * 100)} percent` : ''}</span>}
    </div>
  );
}
