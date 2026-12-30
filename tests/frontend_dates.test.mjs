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

import { datedMileageRate } from '../frontend/src/mileageRates.ts';

test('dated mileage reference covers both 2026 rates and the 2027 rate but never guesses', () => {
  for (const [start,end,rate] of [
    ['2026-01-01','2026-06-30','0.725'], ['2026-06-30','2026-06-30','0.725'],
    ['2026-07-01','2026-12-31','0.76'], ['2026-12-31','2026-12-31','0.76'],
    ['2027-01-01','2027-12-31','0.765'], ['2027-01-01','2027-01-01','0.765'],
    ['2026-06-30','2026-07-01',''], ['2026-12-31','2027-01-01',''],
    ['2026-01-01','2026-12-31',''], ['2027-12-31','2028-01-01',''],
    ['2025-01-01','2026-01-01',''], ['2026-02-30','2026-03-01',''],
    ['2027-02-01','2027-01-01',''], ['invalid','2027-01-01',''],
  ]) assert.equal(datedMileageRate(start,end), rate, start + '–' + end);
});
