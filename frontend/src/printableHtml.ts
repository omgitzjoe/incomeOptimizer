import type { MonthStatement, StatementLine } from './api';
const categories: Record<string, string> = {
  paycheck: 'Paycheck (W-2)', gig: 'Self-employment', other: 'Other income',
  vehicle: 'Vehicle', work: 'Other business expense',
};
function escape(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
  })[c]!);
}
function money(value?: string | null) {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return 'Unavailable';
  const [, sign, whole, cents] = match;
  return sign +'$'+ whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + (cents || '').padEnd(2, '0');
}
function breakdown(title: string, lines: StatementLine[], label: string) {
  return '<h2>'+escape(title)+'</h2>'+(lines.length ? '<table><thead><tr><th>'+escape(label)+
    '</th><th>Category</th><th>Amount</th></tr></thead><tbody>'+lines.map(line =>
      '<tr><td>'+escape(line.label || 'Unspecified')+'</td><td>'+escape(categories[line.kind] ?? line.kind)+
      '</td><td>'+escape(money(line.amount))+'</td></tr>').join('')+'</tbody></table>' :
      '<p>None recorded in this period.</p>');
}
export function monthStatementHtml(report: MonthStatement) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>'+
    '@page{margin:14mm}body{font:14px/1.5 Arial,sans-serif;color:#25212d}h1{font-size:24px}h2{font-size:17px}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border-bottom:1px solid #ccc;text-align:left;padding:6px;overflow-wrap:anywhere}th:last-child,td:last-child{text-align:right}h1,h2{break-after:avoid}tr{break-inside:avoid}thead{display:table-header-group}footer{font-size:12px;border-top:1px solid #aaa;margin-top:20px;padding-top:8px}</style></head><body>'+
    '<p>Income Optimizer · Personal records</p><h1>Monthly income summary</h1><p><strong>'+
    escape(report.month)+'</strong>'+ (report.partial ? ' · Partial month' : '')+'</p><p>Records dated '+escape(report.start)+' through '+escape(report.end)+'.</p>'+
    '<p><strong>Gross income:</strong> '+escape(money(report.gross))+'</p><p><strong>Business expenses applied:</strong> '+escape(money(report.business_expenses))+
    '</p><p><strong>Net income:</strong> '+escape(money(report.net))+'</p>'+
    (report.mileage_missing ? '<p>Missing or zero mileage: $0 vehicle deduction assumed for affected members. Recorded nonvehicle business expenses still count.</p>' : '')+
    breakdown('Income by source',report.income,'Source')+breakdown('Recorded business expenses',report.expenses,'Expense source')+
    (report.expenses.length ? '<p><strong>Recorded expenses total:</strong> '+escape(money(report.recorded_expenses))+'</p>' : '')+
    (report.total_miles !== null ? '<h2>Recorded mileage</h2><p>'+escape(report.work_miles)+' work miles / '+escape(report.total_miles)+' total miles, based on the weeks ending in this period.</p>':'')+
    '<footer>Recorded expenses are listed before any vehicle allocation. The net figure uses the business-use share of actual vehicle costs where available, not a separate standard-mileage deduction. This summary reflects only records entered in the app. It is not an official form or an eligibility determination.</footer></body></html>';
}
