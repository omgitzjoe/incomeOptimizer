import { useEffect, useRef, useState } from 'react';
import { dollars, getMonthStatement } from './api';
import type { MonthStatement, StatementLine } from './api';
import type { PrintableMonthProps } from './PrintableMonth';
import { useTheme } from './ui';

const categories: Record<string, string> = {
  paycheck: 'Paycheck (W-2)', gig: 'Self-employment', other: 'Other income',
  vehicle: 'Vehicle', work: 'Other business expense',
};

function formatDate(date: string, day?: 'numeric') {
  return new Intl.DateTimeFormat(undefined, { month: day ? 'short' : 'long', year: 'numeric', day, timeZone: 'UTC' })
    .format(new Date(date + 'T00:00:00Z'));
}

function Breakdown({ title, lines, label }: { title: string; lines: StatementLine[]; label: string }) {
  return <section aria-label={title}>
    <h2>{title}</h2>
    {lines.length ? <table aria-label={title}>
      <thead><tr><th scope="col">{label}</th><th scope="col">Category</th><th scope="col">Amount</th></tr></thead>
      <tbody>{lines.map((line) => <tr key={JSON.stringify([line.kind, line.label])}>
        <th scope="row">{line.label || 'Unspecified'}</th><td>{categories[line.kind] ?? line.kind}</td><td>{dollars(line.amount)}</td>
      </tr>)}</tbody>
    </table> : <p>None recorded in this period.</p>}
  </section>;
}

const sheetCss = `
.io-paper { width:min(100%, 54rem); margin:0 auto; padding: clamp(14px, 4vw, 32px); box-sizing:border-box;
  font: 15px/1.45 system-ui,sans-serif; color:var(--ink); }
.io-paper article { padding:clamp(14px,4vw,34px); background:var(--surface); border:1px solid var(--border); border-radius:16px; }
.io-paper h1 { font-size:clamp(1.5rem,4.5vw,2rem); line-height:1.2; margin:0 0 .5rem; }
.io-paper h2 { font-size:1.12rem; margin:1.3rem 0 .45rem; }
.io-paper p { margin:.45rem 0 .8rem; }
.io-paper .io-kicker { color:var(--accent); font-weight:750; text-transform:uppercase; letter-spacing:.07em; font-size:.73rem; }
.io-paper .io-actions { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:14px; }
.io-paper button { border:1px solid var(--border); background:var(--surface); color:var(--ink);
  font:inherit; font-weight:700; border-radius:9px; padding:.65rem .88rem; min-height:44px; cursor:pointer; }
.io-paper button:last-child:not(:disabled) { background:var(--accent); color:var(--on-accent); }
.io-paper button:focus-visible, .io-paper h1:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.io-paper button:disabled { opacity:.55; cursor:default; }
.io-paper dl { display:grid; grid-template-columns:1fr; border-top:1px solid var(--border); }
.io-paper dl div { display:flex; justify-content:space-between; align-items:baseline; gap:.7rem; flex-wrap:wrap;
  padding:.48rem 0; border-bottom:1px solid var(--border); }
.io-paper dt { font-weight:650; } .io-paper dd { margin:0; font-weight:750; font-variant-numeric:tabular-nums; }
.io-paper table { border-collapse:collapse; width:100%; table-layout:fixed; }
.io-paper :where(th,td) { padding:.42rem .24rem; border-bottom:1px solid var(--border); text-align:left; vertical-align:top; overflow-wrap:anywhere; }
.io-paper :where(th,td):last-child { text-align:right; font-variant-numeric:tabular-nums; }
.io-paper th:last-child { width:30%; }
.io-paper tbody th { font-weight:550; }
.io-paper footer { margin-top:1.25rem; border-top:1px solid var(--border); padding-top:.55rem; font-size:.86rem; color:var(--mute); }
@media print {
  @page { margin:14mm; }
  html, body, #root { color-scheme:light!important; background:#fff!important; display:block!important;
    overflow:visible!important; height:auto!important; width:auto!important; min-height:0!important; }
  .io-paper { --ink:#111!important; --accent:#222!important; --mute:#333!important; --border:#aaa!important;
    --surface:#fff!important; width:100%; padding:0; font:10pt/1.4 system-ui,sans-serif; }
  .io-paper article { padding:0; border:0; border-radius:0; }
  .io-paper .io-actions, .io-paper .io-device-hint { display:none!important; }
  .io-paper :where(h1,h2) { break-after:avoid; }
  .io-paper :where(tr,dl,footer) { break-inside:avoid; }
  .io-paper thead { display:table-header-group; }
}
`;

export function PrintableMonth({ household, month, reportEnd, onClose }: PrintableMonthProps) {
  const { color } = useTheme();
  const [report, setReport] = useState<MonthStatement>();
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  const hasEntries = !!report && (report.income.length > 0 || report.expenses.length > 0 || report.total_miles !== null);
  useEffect(() => {
    title.current?.focus();
    const previous = document.title;
    document.title = `Income Optimizer - ${month}`;
    return () => { document.title = previous; };
  }, [month]);

  useEffect(() => {
    let active = true;
    void getMonthStatement(household, month, reportEnd).then((data) => {
      if (active) setReport(data);
    }).catch((error) => {
      if (active) setFailed(error instanceof Error ? error.message : 'Could not load the monthly summary.');
    });
    return () => { active = false; };
  }, [household, month, reportEnd, attempt]);

  return <main className="io-paper" style={{
    '--ink': color.ink, '--surface': color.surface, '--border': color.border,
    '--accent': color.accent, '--on-accent': color.onAccent, '--mute': color.mute,
  } as React.CSSProperties}>
    <style>{sheetCss}</style>
    <div className="io-actions">
      <button type="button" onClick={onClose}>Back to history</button>
      <button type="button" disabled={!hasEntries} onClick={() => window.print()}>Print / Save as PDF</button>
    </div>
    <article aria-busy={!report && !failed}>
      <p className="io-kicker">Income Optimizer · Personal records</p>
      <h1 tabIndex={-1} ref={title}>Monthly income summary</h1>
      <p><strong>{formatDate(month + '-01')}</strong>{report?.partial ? ' · Partial month' : ''}</p>
      {!report && (failed ? <>
        <p role="alert">{failed}</p>
        <div className="io-actions"><button type="button" onClick={() => { setFailed(''); setAttempt(attempt + 1); }}>Retry</button></div>
      </> : <p role="status">Loading the monthly summary…</p>)}
      {report && !hasEntries && <p>No records to print for this month.</p>}
      {report && hasEntries && <>
        <p>Records dated {formatDate(report.start, 'numeric')} through {formatDate(report.end, 'numeric')}.</p>
        <p className="io-device-hint">Choose a printer or Save as PDF. On a phone, you can also use your browser’s Print option.</p>
        <dl>
          <div><dt>Gross income</dt><dd>{dollars(report.gross)}</dd></div>
          <div><dt>Business expenses applied</dt><dd>{dollars(report.business_expenses)}</dd></div>
          <div><dt>Net income</dt><dd>{dollars(report.net)}</dd></div>
        </dl>
        {report.mileage_missing && <p>Missing or zero mileage: $0 vehicle deduction assumed for affected members. Recorded nonvehicle business expenses still count.</p>}
        <Breakdown title="Income by source" lines={report.income} label="Source" />
        <Breakdown title="Recorded business expenses" lines={report.expenses} label="Expense source" />
        {!!report.expenses.length && <p><strong>Recorded expenses total:</strong> {dollars(report.recorded_expenses)}</p>}
        {report.total_miles !== null && <section aria-label="Recorded mileage">
          <h2>Recorded mileage</h2>
          <p>{report.work_miles} work miles / {report.total_miles} total miles, based on the weeks ending in this period.</p>
        </section>}
        <footer>
          Recorded expenses are listed before any vehicle allocation. The net figure uses the business-use share of
          actual vehicle costs where available, not a separate standard-mileage deduction.
          This summary reflects only records entered in the app. It is not an official form or an eligibility determination.
        </footer>
      </>}
    </article>
  </main>;
}
