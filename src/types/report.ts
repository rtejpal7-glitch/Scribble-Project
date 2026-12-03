/**
 * Consultation report drafted from a dictation transcript.
 *
 * The report only organises what the doctor dictated. Items the server could
 * not find in the transcript carry flags so they are checked before use; the
 * doctor reviews and edits everything.
 */

/** Who is speaking in the recording. */
export type ConsultationMode = 'dictation' | 'conversation';

export type ReportFlag = 'name-not-in-transcript' | 'source-not-found' | 'number-not-in-transcript' | 'not-stated-as-diagnosis';

/** ICD-11 code the doctor confirmed for a diagnosis. */
export interface IcdCode {
  code: string;
  title: string;
  uri?: string;
}

export interface IcdResult extends IcdCode {
  score?: number;
}

export interface ReportDiagnosis {
  id: string;
  text: string;
  /** Confirmed by the doctor (never set automatically). */
  icd?: IcdCode;
  /** Transcript words this came from (as quoted by the model). */
  source: string;
  flags: ReportFlag[];
}

export interface ReportMedicine {
  id: string;
  name: string;
  strength: string;
  dose: string;
  frequency: string;
  timing: string;
  duration: string;
  route: string;
  instructions: string;
  source: string;
  flags: ReportFlag[];
  /** Added from the doctor's "usual" prescription rather than from the dictation. */
  origin?: 'favourite';
}

export interface ReportPatient {
  name: string;
  age: string;
  sex: string;
}

export interface ClinicalReport {
  version: 1;
  /** When the draft was generated (null if written by hand). */
  generatedAt: number | null;
  model: string | null;
  /** Hash of the transcript the draft was generated from (detects later changes). */
  transcriptHash: string | null;
  updatedAt: number;
  visitDate: string;
  patient: ReportPatient;
  /** One complaint per line, e.g. "Itching (2 weeks)". */
  complaints: string;
  history: string;
  examination: string;
  diagnosis: ReportDiagnosis[];
  medicines: ReportMedicine[];
  /** One per line. */
  investigations: string;
  /** One per line. */
  advice: string;
  followUp: string;
  /** Things the model could not understand; shown for the doctor to check. */
  unclear: string[];
  /** The doctor confirmed they reviewed this report. */
  reviewed: boolean;
  /** The doctor changed the report; live updates stop so their edits are never overwritten. */
  edited: boolean;
  /** Consultation mode the draft was made with. */
  mode?: ConsultationMode;
  /** Hindi copy for the patient, translated from this (English) report on request. */
  hindi?: ReportHindi;
}

export interface ReportHindi {
  /** Hash of the English text it was translated from (detects later changes). */
  forHash: string;
  translatedAt: number;
  model: string | null;
  /** Hindi text by item key (see reportTextItems). */
  items: Record<string, string>;
  /** Items left in English because the translation changed a number. */
  keptEnglish: string[];
}

/** Shape returned by POST /v1/report on the speech server. */
export interface ServerReport {
  patient: ReportPatient;
  chief_complaints: Array<{ complaint: string; duration: string }>;
  history: string;
  examination: string;
  diagnosis: Array<{ text: string; source: string; flags: ReportFlag[] }>;
  medicines: Array<Omit<ReportMedicine, 'id'>>;
  investigations: string[];
  advice: string[];
  follow_up: string;
  unclear: string[];
}

export interface ClinicProfile {
  clinicName: string;
  address: string;
  phone: string;
  doctorName: string;
  qualification: string;
  registrationNo: string;
}

export const FLAG_TEXT: Record<ReportFlag, string> = {
  'name-not-in-transcript': 'Name not found in the dictation',
  'source-not-found': "Couldn't find where this was said",
  'number-not-in-transcript': 'Number not found in the dictation',
  'not-stated-as-diagnosis': 'Check: was this said as the diagnosis?',
};
