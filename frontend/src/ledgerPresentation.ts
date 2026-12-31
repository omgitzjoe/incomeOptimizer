// Shared categories and exact-decimal display for the ledger's forms and reports.
// Keep these persisted category IDs stable; the labels are presentation only.
export const incomeCategories: [string, string][] = [
  ['paycheck', 'Paycheck (W-2)'],
  ['gig', 'Self-employment'],
  ['other', 'Other income'],
];
export const expenseCategories: [string, string][] = [
  ['vehicle', 'Vehicle'],
  ['work', 'Other business expense'],
];
export const categoryLabels: Record<string, string> = Object.fromEntries([
  ...incomeCategories, ...expenseCategories,
]);
export const categoryChoices = {
  income: incomeCategories.map(([id]) => id),
  expense: expenseCategories.map(([id]) => id),
};

// Format decimal strings directly: Number would round large ledger totals.
export function dollars(input?: string | null) {
  if (input == null) return 'Unavailable';
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(input));
  if (!match) return 'Unavailable';
  const [, sign, whole, cents] = match;
  return sign + '$' + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + (cents || '').padEnd(2, '0');
}
