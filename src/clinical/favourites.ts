import { useSyncExternalStore } from 'react';
import type { ClinicalReport, IcdCode, ReportMedicine } from '../types/report';
import { createId } from '../utils/id';
import { emptyMedicine, lines } from './report';

/**
 * The doctor's "usual" prescriptions, one per diagnosis. Matched by ICD-11
 * code when the diagnosis has one, otherwise by the diagnosis wording.
 * Stored in this browser only; they are the doctor's own choices, not advice.
 */
export interface FavouriteMedicine {
  name: string;
  strength: string;
  dose: string;
  frequency: string;
  timing: string;
  duration: string;
  route: string;
  instructions: string;
}

export interface Favourite {
  id: string;
  /** Diagnosis as the doctor wrote it. */
  label: string;
  icd?: IcdCode;
  medicines: FavouriteMedicine[];
  investigations: string[];
  advice: string[];
  uses: number;
  updatedAt: number;
}

const KEY = 'inkflow:favourites';
const listeners = new Set<() => void>();

function load(): Favourite[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as Favourite[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

let favourites: Favourite[] = typeof window === 'undefined' ? [] : load();

function save(next: Favourite[]) {
  favourites = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full or unavailable: keep in memory */
  }
  listeners.forEach((l) => l());
}

export const normLabel = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(provisional\)/g, '')
    .replace(/[^a-z0-9ऀ-ॿ]+/g, ' ')
    .trim();

export const favouriteStore = {
  get: () => favourites,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Finds the usual for a diagnosis: same ICD-11 code, else same wording. */
  find(dx: { text: string; icd?: IcdCode }): Favourite | undefined {
    if (dx.icd) {
      const byCode = favourites.find((f) => f.icd?.code === dx.icd!.code);
      if (byCode) return byCode;
    }
    const label = normLabel(dx.text);
    return label ? favourites.find((f) => normLabel(f.label) === label) : undefined;
  },
  /** Saves (or replaces) the usual for a diagnosis from the report's current prescription. */
  saveFrom(report: ClinicalReport, dx: { text: string; icd?: IcdCode }): Favourite {
    const existing = this.find(dx);
    const fav: Favourite = {
      id: existing?.id ?? createId('f_'),
      label: dx.text.trim(),
      icd: dx.icd ?? existing?.icd,
      medicines: report.medicines
        .filter((m) => m.name.trim())
        .map((m) => ({
          name: m.name.trim(),
          strength: m.strength,
          dose: m.dose,
          frequency: m.frequency,
          timing: m.timing,
          duration: m.duration,
          route: m.route,
          instructions: m.instructions,
        })),
      investigations: lines(report.investigations),
      advice: lines(report.advice),
      uses: existing?.uses ?? 0,
      updatedAt: Date.now(),
    };
    save([fav, ...favourites.filter((f) => f.id !== fav.id)]);
    return fav;
  },
  markUsed(id: string) {
    save(favourites.map((f) => (f.id === id ? { ...f, uses: f.uses + 1, updatedAt: f.updatedAt } : f)));
  },
  remove(id: string) {
    save(favourites.filter((f) => f.id !== id));
  },
};

export function useFavourites(): Favourite[] {
  return useSyncExternalStore(favouriteStore.subscribe, favouriteStore.get, favouriteStore.get);
}

const sameName = (a: string, b: string) => normLabel(a) === normLabel(b);

/** Medicines of a usual that the report doesn't have yet. */
export function missingMedicines(fav: Favourite, report: ClinicalReport): FavouriteMedicine[] {
  return fav.medicines.filter((m) => !report.medicines.some((r) => sameName(r.name, m.name)));
}

/** Report medicines for usual items (marked as coming from the usual, so they aren't flagged as unheard). */
export function toReportMedicines(items: FavouriteMedicine[]): ReportMedicine[] {
  return items.map((m) => ({ ...emptyMedicine(), ...m, source: '', flags: [], origin: 'favourite' as const }));
}

/** Adds lines that aren't already present. */
export function mergeLines(existing: string, extra: string[]): string {
  const have = new Set(lines(existing).map((l) => normLabel(l)));
  const add = extra.filter((l) => !have.has(normLabel(l)));
  return [existing.trim(), ...add].filter(Boolean).join('\n');
}
