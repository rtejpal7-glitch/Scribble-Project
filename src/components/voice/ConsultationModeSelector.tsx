import type { ReactNode } from 'react';
import type { ConsultationMode } from '../../types/report';

interface Props {
  value: ConsultationMode;
  onChange(mode: ConsultationMode): void;
  disabled?: boolean;
}

const OPTIONS: Array<{ id: ConsultationMode; label: string; hint: string; icon: ReactNode }> = [
  {
    id: 'dictation',
    label: 'Doctor dictating',
    hint: 'Only you speak: complaints, findings, diagnosis and medicines, in your own words.',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="7.5" r="3.5" />
        <path d="M5 20c.8-3.6 3.6-5.6 7-5.6s6.2 2 7 5.6" />
      </svg>
    ),
  },
  {
    id: 'conversation',
    label: 'Doctor + patient',
    hint: 'Record the consultation itself. The report takes symptoms from the patient and the plan from you.',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="8.5" cy="8" r="3" />
        <circle cx="16.5" cy="9" r="2.5" />
        <path d="M2.8 19.5c.6-3 2.9-4.8 5.7-4.8s5.1 1.8 5.7 4.8" />
        <path d="M15 14.6c2.6-.2 4.9 1.3 5.6 4.4" />
      </svg>
    ),
  },
];

/** Who is speaking in the recording; decides how the report reads the transcript. */
export function ConsultationModeSelector({ value, onChange, disabled }: Props) {
  const current = OPTIONS.find((o) => o.id === value)!;
  return (
    <div>
      <div className="mb-2 text-[13px] font-semibold text-slate-700">Who's speaking</div>
      <div role="radiogroup" aria-label="Who's speaking" className="grid grid-cols-2 gap-2">
        {OPTIONS.map((o) => {
          const selected = o.id === value;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(o.id)}
              data-testid={`mode-${o.id}`}
              className={`flex flex-col items-start gap-1.5 rounded-2xl px-3 py-2.5 text-left text-[13px] font-semibold transition-[background-color,box-shadow,transform] active:scale-[0.97] disabled:opacity-50 ${
                selected
                  ? 'bg-white text-blue-800 shadow-[0_6px_18px_-8px_rgb(91_68_238/0.55)] ring-2 ring-blue-500 ring-inset'
                  : 'bg-white/70 text-slate-600 ring-1 ring-slate-200 ring-inset hover:bg-white hover:text-slate-900'
              }`}
            >
              <span className={`flex h-8 w-8 items-center justify-center rounded-full ${selected ? 'brand-gradient text-white' : 'bg-slate-100 text-slate-400'}`}>{o.icon}</span>
              {o.label}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[12.5px] leading-snug text-slate-500">{current.hint}</p>
    </div>
  );
}
