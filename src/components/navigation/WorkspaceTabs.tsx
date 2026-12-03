import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export type WorkspaceId = 'voice' | 'handwriting';

interface Props {
  active: WorkspaceId;
  onChange(id: WorkspaceId): void;
  /** Small indicator (e.g. recording dot) per tab. */
  badges?: Partial<Record<WorkspaceId, ReactNode>>;
}

const TABS: Array<{ id: WorkspaceId; label: string; icon: ReactNode }> = [
  {
    id: 'voice',
    label: 'Voice to Text',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
        <rect x="9" y="2" width="6" height="12" rx="3" />
        <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
        <path d="M12 18v4" />
      </svg>
    ),
  },
  {
    id: 'handwriting',
    label: 'Handwriting to Text',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
    ),
  },
];

/** Segmented control with a sliding pill, switching between the two input workspaces. */
export function WorkspaceTabs({ active, onChange, badges }: Props) {
  const refs = useRef<Partial<Record<WorkspaceId, HTMLButtonElement | null>>>({});
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current[active];
      if (el) setPill({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    window.addEventListener('resize', measure);
    document.fonts?.ready.then(measure).catch(() => {});
    return () => window.removeEventListener('resize', measure);
  }, [active]);
  return (
    <div role="tablist" aria-label="Input workspace" className="relative my-2.5 inline-flex rounded-full bg-slate-100 p-1">
      {pill && (
        <span
          className="absolute top-1 bottom-1 rounded-full bg-white shadow-[0_2px_8px_-2px_rgb(30_20_90/0.18)] transition-[left,width] duration-300 ease-[cubic-bezier(0.3,1.3,0.5,1)] motion-reduce:transition-none"
          style={{ left: pill.left, width: pill.width }}
          aria-hidden="true"
        />
      )}
      {TABS.map((t) => {
        const selected = t.id === active;
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={selected}
            aria-controls={`panel-${t.id}`}
            onClick={() => onChange(t.id)}
            className={`relative inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-[14px] font-semibold whitespace-nowrap transition-colors sm:px-4 ${
              selected ? 'text-blue-700' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.icon}
            <span className="hidden min-[420px]:inline">{t.label}</span>
            <span className="min-[420px]:hidden">{t.id === 'voice' ? 'Voice' : 'Handwriting'}</span>
            {badges?.[t.id]}
          </button>
        );
      })}
    </div>
  );
}
