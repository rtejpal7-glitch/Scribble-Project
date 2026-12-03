import { createPortal } from 'react-dom';
import type { ClinicalReport, ClinicProfile } from '../../types/report';
import { lines } from '../../clinical/report';
import { HI, hindiOr, sexInHindi } from '../../clinical/reportHindi';

/**
 * Print layout for a report (A4). Rendered into <body> and only shown while
 * printing, so "Print / PDF" uses the browser's own print dialog: printing on
 * paper or "Save as PDF" both work, and Hindi text prints with system fonts.
 */
export function printReport() {
  const root = document.documentElement;
  root.classList.add('printing-report');
  const done = () => {
    root.classList.remove('printing-report');
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  // Some browsers (iOS) return from print() immediately; afterprint still fires.
  setTimeout(() => window.print(), 0);
}

function formatDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function Block({ title, items, asList }: { title: string; items: string[]; asList?: boolean }) {
  if (!items.length) return null;
  return (
    <div className="rp-block">
      <div className="rp-h">{title}</div>
      {asList || items.length > 1 ? (
        <ul>
          {items.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      ) : (
        <p>{items[0]}</p>
      )}
    </div>
  );
}

const EN = {
  patient: 'Patient',
  age: 'Age',
  sex: 'Sex',
  date: 'Date',
  complaints: 'Chief complaints',
  history: 'History',
  examination: 'Examination',
  diagnosis: 'Diagnosis',
  medicine: 'Medicine',
  dose: 'Dose',
  frequency: 'How often',
  timing: 'When',
  duration: 'How long',
  investigations: 'Investigations',
  advice: 'Advice',
  followUp: 'Follow-up',
  signature: "Doctor's signature",
  draft: 'DRAFT — NOT REVIEWED BY THE DOCTOR',
};

export function ReportPrint({ report, clinic, lang = 'en' }: { report: ClinicalReport; clinic: ClinicProfile; lang?: 'en' | 'hi' }) {
  const meds = report.medicines.filter((m) => m.name.trim());
  const p = report.patient;
  const L = lang === 'hi' ? HI : EN;
  // Hindi copy: translated text by key, falling back to the English.
  const tr = (key: string, english: string) => (lang === 'hi' ? hindiOr(report, key, english) : english);
  const trLines = (prefix: string, text: string) => lines(text).map((l, i) => tr(`${prefix}.${i}`, l));
  return createPortal(
    <div className="report-print-root speech-text" aria-hidden="true" lang={lang}>
      {!report.reviewed && <div className="rp-draft">{L.draft}</div>}
      <header className="rp-head">
        <div>
          {clinic.clinicName && <div className="rp-clinic">{clinic.clinicName}</div>}
          {clinic.address && <div>{clinic.address}</div>}
          {clinic.phone && <div>Phone: {clinic.phone}</div>}
        </div>
        <div className="rp-doctor">
          {clinic.doctorName && <div className="rp-dname">{clinic.doctorName}</div>}
          {clinic.qualification && <div>{clinic.qualification}</div>}
          {clinic.registrationNo && <div>Reg. no. {clinic.registrationNo}</div>}
        </div>
      </header>
      <div className="rp-patient">
        <span>
          <b>{L.patient}:</b> {p.name || '—'}
        </span>
        <span>
          <b>{L.age}:</b> {p.age || '—'}
        </span>
        <span>
          <b>{L.sex}:</b> {(lang === 'hi' ? sexInHindi(p.sex) : p.sex) || '—'}
        </span>
        <span>
          <b>{L.date}:</b> {formatDate(report.visitDate)}
        </span>
      </div>

      <Block title={L.complaints} items={trLines('complaints', report.complaints)} asList />
      <Block title={L.history} items={lines(tr('history', report.history.trim()))} />
      <Block title={L.examination} items={lines(tr('examination', report.examination.trim()))} />
      <Block
        title={L.diagnosis}
        items={report.diagnosis.filter((d) => d.text.trim()).map((d) => tr(`diagnosis.${d.id}`, d.text.trim()) + (d.icd ? `  (ICD-11 ${d.icd.code})` : ''))}
      />

      {meds.length > 0 && (
        <div className="rp-block">
          <div className="rp-rx">℞</div>
          <table className="rp-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{L.medicine}</th>
                <th>{L.dose}</th>
                <th>{L.frequency}</th>
                <th>{L.timing}</th>
                <th>{L.duration}</th>
              </tr>
            </thead>
            <tbody>
              {meds.map((m, i) => (
                <tr key={m.id}>
                  <td>{i + 1}</td>
                  <td>
                    <b>{[m.name, m.strength].filter(Boolean).join(' ')}</b>
                    {m.route && m.route.toLowerCase() !== 'oral' && <div className="rp-sub">{tr(`med.${m.id}.route`, m.route)}</div>}
                    {m.instructions && <div className="rp-sub">{tr(`med.${m.id}.instructions`, m.instructions)}</div>}
                  </td>
                  <td>{m.dose && tr(`med.${m.id}.dose`, m.dose)}</td>
                  <td>{m.frequency && tr(`med.${m.id}.frequency`, m.frequency)}</td>
                  <td>{m.timing && tr(`med.${m.id}.timing`, m.timing)}</td>
                  <td>{m.duration && tr(`med.${m.id}.duration`, m.duration)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Block title={L.investigations} items={trLines('investigations', report.investigations)} asList />
      <Block title={L.advice} items={trLines('advice', report.advice)} asList />
      {report.followUp.trim() && (
        <div className="rp-block">
          <b>{L.followUp}:</b> {tr('followUp', report.followUp.trim())}
        </div>
      )}

      <footer className="rp-sign">
        <div className="rp-line" />
        <div>{clinic.doctorName ? `${clinic.doctorName}` : L.signature}</div>
      </footer>
    </div>,
    document.body,
  );
}
