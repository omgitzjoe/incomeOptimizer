// Date-only strings are calendar dates, not timestamps. Use UTC arithmetic
// so navigating a month never moves a selected day across time zones.
export type CalendarMonth = { year: number; month: number };
export type CalendarDay = CalendarMonth & { day: number };

export const monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

export function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function parseCalendarMonth(value: string): CalendarMonth | undefined {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return year >= 1 && year <= 9999 && month >= 1 && month <= 12 ? { year, month } : undefined;
}

export function parseCalendarDay(value: string): CalendarDay | undefined {
  const match = /^(\d{4}-\d{2})-(\d{2})$/.exec(value);
  if (!match) return;
  const month = parseCalendarMonth(match[1]);
  if (!month) return;
  const day = Number(match[2]);
  return day >= 1 && day <= daysInMonth(month.year, month.month) ? { ...month, day } : undefined;
}

export function formatCalendarMonth({ year, month }: CalendarMonth): string {
  return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0');
}

export function formatCalendarDay(value: CalendarDay): string {
  return formatCalendarMonth(value) + '-' + String(value.day).padStart(2, '0');
}

export function moveCalendarMonth(value: CalendarMonth, offset: number): CalendarMonth {
  const index = (value.year - 1) * 12 + value.month - 1;
  const next = Math.max(0, Math.min(9999 * 12 - 1, index + offset));
  return { year: Math.floor(next / 12) + 1, month: next % 12 + 1 };
}

export function calendarWeeks({ year, month }: CalendarMonth): (number | null)[][] {
  // Explicit setUTCFullYear also avoids Date.UTC's 1900 offset for years 1–99.
  const first = new Date(0);
  first.setUTCFullYear(year, month - 1, 1);
  const leading = (first.getUTCDay() + 6) % 7;
  const length = daysInMonth(year, month);
  const cells = Math.ceil((leading + length) / 7) * 7;
  const rows: (number | null)[][] = [];
  for (let offset = 0; offset < cells; offset += 7) {
    rows.push(Array.from({ length: 7 }, (_, day) => {
      const number = offset + day - leading + 1;
      return number >= 1 && number <= length ? number : null;
    }));
  }
  return rows;
}
