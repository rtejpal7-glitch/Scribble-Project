import { memo, useMemo } from 'react';
import { align } from '../../recognition/speech/evaluation';
import { useMedicineMatcher } from '../../clinical/medicineStore';
import { suggestionWarnings } from '../../clinical/suggestionSafety';

interface Props {
  text: string;
  suggestion: string;
  reason?: string;
  onApply(text: string): void;
  onDismiss(): void;
}

/** "Did you mean …?" card for a sentence the sentence check thinks was misheard. */
function SentenceSuggestionImpl({ text, suggestion, reason, onApply, onDismiss }: Props) {
  const matcher = useMedicineMatcher();
  const warnings = useMemo(() => suggestionWarnings(text, suggestion, matcher), [text, suggestion, matcher]);
  const ops = useMemo(() => {
    const tok = (s: string) => s.split(/\s+/).filter(Boolean);
    // Compare case-insensitively but display the suggestion's own words.
    const a = tok(text),
      b = tok(suggestion);
    const { ops } = align(a.map((w) => w.toLowerCase()), b.map((w) => w.toLowerCase()));
    let j = 0;
    return ops.map((o) => {
      if (o.op === 'del') return { op: o.op, word: a.find((w) => w.toLowerCase() === o.ref) ?? o.ref ?? '' };
      const word = b[j++] ?? o.hyp ?? '';
      return { op: o.op, word };
    });
  }, [text, suggestion]);

  return (
    <div
      className="relative mt-1 mb-2 ml-12 rounded-xl bg-white px-3.5 py-3 text-[13px] text-slate-800 shadow-[0_6px_20px_-6px_rgb(23_32_54/0.22)] ring-1 ring-amber-300"
      data-testid="sentence-suggestion"
    >
      <span className="absolute -top-[6px] right-5 h-3 w-3 rotate-45 border-t border-l border-amber-300 bg-white" aria-hidden="true" />
      <div className="text-[12.5px] font-semibold text-amber-800">This may have been misheard. Did you mean:</div>
      <p className="speech-text mt-1 text-[15px] leading-relaxed">
        {ops.map((o, i) =>
          o.op === 'del' ? null : (
            <span key={i} className={o.op === 'ok' ? '' : 'rounded bg-amber-100 px-0.5 font-semibold text-amber-950'}>
              {o.word}{' '}
            </span>
          ),
        )}
      </p>
      {reason && <p className="mt-1 text-[12px] text-slate-500">{reason}</p>}
      {warnings.length > 0 && (
        <p className="mt-1 rounded bg-amber-100 px-1.5 py-0.5 text-[12px] font-medium text-amber-900">
          ⚠ This suggestion {warnings.join(' and ')}. Check carefully before using it.
        </p>
      )}
      <div className="mt-2.5 flex gap-2">
        <button type="button" onClick={() => onApply(suggestion)} className="btn-primary h-8 px-3 text-[12.5px]">
          Use suggestion
        </button>
        <button type="button" onClick={onDismiss} className="btn-secondary h-8 px-3 text-[12.5px]">
          Keep as is
        </button>
      </div>
    </div>
  );
}

export const SentenceSuggestion = memo(SentenceSuggestionImpl);
