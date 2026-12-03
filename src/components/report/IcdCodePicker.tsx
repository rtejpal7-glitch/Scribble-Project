import { useEffect, useRef, useState } from 'react';
import type { IcdCode, IcdResult } from '../../types/report';
import { SpeechError } from '../../types/speech';
import { Spinner } from '../editor/RecognitionStatus';
import { XIcon } from '../common/icons';

export type IcdSearch = (q: string, signal?: AbortSignal) => Promise<IcdResult[]>;

// Shared across the report: same phrase, same answer.
const cache = new Map<string, IcdResult[]>();
let notConfigured: string | null = null;

interface Props {
  /** The diagnosis as written; suggestions are searched for it. */
  text: string;
  value?: IcdCode;
  search: IcdSearch | null;
  onChange(code: IcdCode | undefined): void;
}

/**
 * ICD-11 code under a diagnosis. Suggests codes for the diagnosis text; the
 * doctor confirms one with a tap (never automatic) or searches for another.
 */
export function IcdCodePicker({ text, value, search, onChange }: Props) {
  const [results, setResults] = useState<IcdResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(notConfigured);
  const [query, setQuery] = useState<string | null>(null); // manual search box
  const abort = useRef<AbortController | null>(null);
  const q = (query ?? text).trim();

  useEffect(() => {
    if (value || !search || notConfigured || q.length < 3) {
      setResults(null);
      return;
    }
    const key = q.toLowerCase();
    if (cache.has(key)) {
      setResults(cache.get(key)!);
      return;
    }
    const t = setTimeout(async () => {
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      setLoading(true);
      try {
        const res = await search(q, ctrl.signal);
        cache.set(key, res);
        setResults(res);
        setError(null);
      } catch (e) {
        if (ctrl.signal.aborted) return;
        if (e instanceof SpeechError && e.kind === 'not-configured') notConfigured = e.message;
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (abort.current === ctrl) setLoading(false);
      }
    }, 650);
    return () => clearTimeout(t);
  }, [q, value, search]);
  useEffect(() => () => abort.current?.abort(), []);

  if (value) {
    return (
      <div className="mt-1 flex flex-wrap items-center gap-1.5 px-1.5" data-testid="icd-confirmed">
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11.5px] font-bold text-emerald-900">
          <span aria-hidden="true">✓</span> ICD-11 {value.code}
        </span>
        <span className="text-[12px] text-slate-500">{value.title}</span>
        <button type="button" aria-label="Remove code" title="Change code" className="rounded p-0.5 text-slate-300 hover:text-slate-600" onClick={() => onChange(undefined)}>
          <XIcon size={12} />
        </button>
      </div>
    );
  }
  if (!search || !text.trim()) return null;
  if (error && notConfigured) {
    return (
      <p className="mt-1 px-1.5 text-[11.5px] text-slate-400" title={error}>
        ICD-11 codes: add your free WHO keys to the speech server to turn this on.
      </p>
    );
  }
  return (
    <div className="mt-1 px-1.5" data-testid="icd-suggestions">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11.5px] font-semibold text-slate-400">ICD-11</span>
        {loading && <Spinner />}
        {!loading && results?.length === 0 && <span className="text-[12px] text-slate-400">No match{query !== null ? '' : ' for this wording'}</span>}
        {!loading &&
          results?.slice(0, 3).map((r) => (
            <button
              key={r.code}
              type="button"
              onClick={() => {
                onChange({ code: r.code, title: r.title, uri: r.uri });
                setQuery(null);
              }}
              className="group inline-flex max-w-full items-center gap-1.5 rounded-full bg-white px-2 py-0.5 text-left text-[12px] ring-1 ring-slate-200 ring-inset transition hover:bg-blue-50 hover:ring-blue-400 active:scale-[0.97]"
              title="Tap to confirm this code"
              data-testid="icd-option"
            >
              <span className="font-bold text-blue-700">{r.code}</span>
              <span className="truncate text-slate-600">{r.title}</span>
            </button>
          ))}
        {error && !notConfigured && <span className="text-[11.5px] text-red-700">{error}</span>}
        {query === null ? (
          <button type="button" className="text-[11.5px] font-semibold text-slate-400 hover:text-blue-700" onClick={() => setQuery(text)}>
            Search…
          </button>
        ) : (
          <input
            autoFocus
            className="sheet-field w-44 px-1.5 py-0.5 text-[12px]"
            value={query}
            placeholder="Search ICD-11"
            aria-label="Search ICD-11"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery(null)}
          />
        )}
      </div>
    </div>
  );
}
