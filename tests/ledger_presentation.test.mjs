import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryChoices, categoryLabels, incomeCategories, expenseCategories, dollars } from '../frontend/src/ledgerPresentation.ts';

test('entry and report categories use the same persisted IDs, order and labels', () => {
  assert.deepEqual(categoryChoices, { income: ['paycheck', 'gig', 'other'], expense: ['vehicle', 'work'] });
  assert.deepEqual(categoryLabels, {
    paycheck: 'Paycheck (W-2)', gig: 'Self-employment', other: 'Other income',
    vehicle: 'Vehicle', work: 'Other business expense',
  });
  assert.deepEqual(Object.fromEntries([...incomeCategories, ...expenseCategories]), categoryLabels);
});

test('currency formatting preserves exact large decimal amounts and rejects invalid precision', () => {
  for (const [input, expected] of [
    ['0', '$0.00'], ['12.5', '$12.50'], ['-1234.05', '-$1,234.05'],
    ['9007199254740993.01', '$9,007,199,254,740,993.01'],
    [null, 'Unavailable'], [undefined, 'Unavailable'], ['1.234', 'Unavailable'],
    ['', 'Unavailable'], ['NaN', 'Unavailable'], ['1e2', 'Unavailable'],
  ]) assert.equal(dollars(input), expected);
});
