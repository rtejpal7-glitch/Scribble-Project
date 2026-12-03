import { useEffect } from 'react';
import { favouriteStore, useFavourites } from '../../clinical/favourites';
import { XIcon } from '../common/icons';

interface Props {
  open: boolean;
  onClose(): void;
}

export const StarIcon = ({ size = 16, filled = false }: { size?: number; filled?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden="true">
    <path d="m12 3.2 2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-2.9-5.4 2.9 1.1-6-4.5-4.2 6.1-.8Z" />
  </svg>
);

/** The doctor's saved "usual" prescriptions, one per diagnosis. */
export function FavouritesDialog({ open, onClose }: Props) {
  const favourites = useFavourites();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="fav-title" className="flex max-h-[92dvh] w-full max-w-xl flex-col rounded-t-3xl bg-white shadow-xl sm:rounded-3xl">
        <div className="flex items-center gap-2 px-5 pt-4 pb-3">
          <span className="text-amber-500">
            <StarIcon size={18} filled />
          </span>
          <h2 id="fav-title" className="flex-1 text-[16px] font-bold text-slate-900">
            My usuals
          </h2>
          <button className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100" onClick={onClose} aria-label="Close">
            <XIcon />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          <p className="text-[13px] leading-relaxed text-slate-500">
            Your own go-to prescriptions, one per diagnosis. When a report has the same diagnosis (same ICD-11 code, or the same wording), your usual is offered with one tap. Save one from the
            report with <b>Save as my usual</b>. Stored on this device.
          </p>
          {favourites.length === 0 ? (
            <div className="mt-6 rounded-2xl bg-slate-50 px-4 py-8 text-center text-[13.5px] text-slate-500">No usuals yet. Review a prescription you give often and tap ★ Save as my usual.</div>
          ) : (
            <ul className="mt-4 space-y-2.5" data-testid="favourites-list">
              {favourites.map((f) => (
                <li key={f.id} className="rounded-2xl bg-slate-50 px-4 py-3">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-bold text-slate-900">
                        {f.label}
                        {f.icd && <span className="ml-2 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[11px] font-bold text-emerald-900">ICD-11 {f.icd.code}</span>}
                      </div>
                      <div className="mt-1 text-[12.5px] leading-relaxed text-slate-600">
                        {f.medicines.map((m) => [m.name, m.strength, m.frequency, m.duration && `× ${m.duration}`].filter(Boolean).join(' ')).join(' · ') || 'No medicines'}
                      </div>
                      <div className="mt-1 text-[11.5px] text-slate-400">
                        Used {f.uses} time{f.uses === 1 ? '' : 's'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="rounded-full px-2.5 py-1 text-[12px] font-semibold text-red-600 hover:bg-red-50"
                      onClick={() => favouriteStore.remove(f.id)}
                      aria-label={`Delete usual for ${f.label}`}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
