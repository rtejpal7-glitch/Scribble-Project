import type { ClinicalReport } from '../types/report';
import { lines, textHash } from './report';

/**
 * Text items of a report that are translated for the Hindi copy, by stable key.
 * Medicine names, strengths and patient names are never translated.
 */
export function reportTextItems(r: ClinicalReport): Record<string, string> {
  const items: Record<string, string> = {};
  const put = (k: string, v: string) => {
    if (v && v.trim()) items[k] = v.trim();
  };
  lines(r.complaints).forEach((l, i) => put(`complaints.${i}`, l));
  put('history', r.history);
  put('examination', r.examination);
  r.diagnosis.forEach((d) => put(`diagnosis.${d.id}`, d.text));
  r.medicines.forEach((m) => {
    for (const f of ['dose', 'frequency', 'timing', 'duration', 'route', 'instructions'] as const) put(`med.${m.id}.${f}`, m[f]);
  });
  lines(r.investigations).forEach((l, i) => put(`investigations.${i}`, l));
  lines(r.advice).forEach((l, i) => put(`advice.${i}`, l));
  put('followUp', r.followUp);
  return items;
}

export const englishContentHash = (r: ClinicalReport) => textHash(JSON.stringify(reportTextItems(r)));

/** Hindi text for a key, falling back to the English. */
export function hindiOr(r: ClinicalReport, key: string, english: string): string {
  return r.hindi?.items[key] ?? english;
}

export const HI = {
  patient: 'रोगी',
  age: 'आयु',
  sex: 'लिंग',
  date: 'दिनांक',
  complaints: 'मुख्य शिकायतें',
  history: 'इतिहास',
  examination: 'जाँच',
  diagnosis: 'निदान',
  medicine: 'दवा',
  dose: 'खुराक',
  frequency: 'कितनी बार',
  timing: 'कब',
  duration: 'कितने दिन',
  route: 'कैसे लें',
  instructions: 'निर्देश',
  investigations: 'जाँचें (टेस्ट)',
  advice: 'सलाह',
  followUp: 'दोबारा दिखाएँ',
  signature: 'डॉक्टर के हस्ताक्षर',
  draft: 'ड्राफ़्ट — डॉक्टर द्वारा जाँचा नहीं गया',
} as const;

const SEX_HI: Record<string, string> = { male: 'पुरुष', m: 'पुरुष', female: 'महिला', f: 'महिला', other: 'अन्य' };
export const sexInHindi = (sex: string) => SEX_HI[sex.trim().toLowerCase()] ?? sex;
