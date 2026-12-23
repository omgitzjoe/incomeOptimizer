// ISO week years are determined by the Thursday in the Monday–Sunday week.
export function spreadsheetYear(referenceDate: string): number {
  const thursday = new Date(referenceDate + 'T12:00:00Z');
  const weekday = thursday.getUTCDay() || 7;
  thursday.setUTCDate(thursday.getUTCDate() + 4 - weekday);
  return thursday.getUTCFullYear();
}
