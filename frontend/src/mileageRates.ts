// Published optional IRS business standard mileage rates, dollars per mile.
// The IRS Notice 2027-2 establishes only the 2027 calendar year, not later years.
// https://www.irs.gov/newsroom/irs-sets-an-increase-in-the-business-standard-mileage-rate-to-76-point-5-cents-per-mile-for-2027
export const standardMileagePeriods = [
  { start: '2026-01-01', end: '2026-06-30', rate: '0.725' },
  { start: '2026-07-01', end: '2026-12-31', rate: '0.76' },
  { start: '2027-01-01', end: '2027-12-31', rate: '0.765' },
] as const;
export const mileageReferenceUrl = 'https://www.irs.gov/tax-professionals/standard-mileage-rates';

export function datedMileageRate(start: string, end: string): string {
  // Require valid date-only values. A period crossing a rate change or outside
  // the schedule cannot safely imply one IRS rate; never guess or prorate.
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
  if (!validDate(start) || !validDate(end) || start > end) return '';
  return standardMileagePeriods.find(period => start >= period.start && end <= period.end)?.rate ?? '';
}
