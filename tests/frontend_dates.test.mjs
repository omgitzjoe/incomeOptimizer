import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spreadsheetYear } from '../frontend/src/reportDates.ts';

test('spreadsheet opens the ISO week-year, not necessarily the calendar year', () => {
  for (const [day, expected] of [
    ['2026-12-23', 2026], ['2026-12-28', 2026], ['2026-12-31', 2026],
    ['2027-01-01', 2026], ['2027-01-03', 2026], ['2027-01-04', 2027],
    ['2018-12-31', 2019], ['2024-12-30', 2025],
    ['2024-02-29', 2024], ['2025-01-01', 2025],
  ]) {
    assert.equal(spreadsheetYear(day), expected, day);
  }
});
