// Serve frontend/dist on 127.0.0.1:5052. This exercises the compiled UI with
// synthetic API responses only; a real ledger must never be used for this test.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.DEMO_TEST_ORIGIN || 'http://127.0.0.1:5052';
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true, args: ['--no-sandbox'] });
const gross = (n = '0.00') => ({ gross: n, business_expenses: '0.00', net: n });
const january = '2026-01';
const item = { month: january, as_of: '2026-01-31', monthly_limit: '1836.00', monthly_income: null, amount_over: null,
  amount_below: null, source_url: null, effective_month: null, status: 'not_enough_info', reason: 'no_income_records', ongoing: true };

async function setup(width) {
  const page = await browser.newPage({ viewport: { width, height: 840 } });
  let recent = [];
  let benefits = [item];
  let permitEntry = false;
  const mutations = [];
  const unexpected = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) { unexpected.push(url.origin); return route.abort(); }
    if (!url.pathname.startsWith('/api/v1/')) return route.continue();
    const path = url.pathname.slice('/api/v1'.length);
    const method = request.method();
    if (method !== 'GET') {
      mutations.push([method, path, request.postDataJSON()]);
      if (permitEntry && method === 'POST' && path === '/households/1/records/income') {
        const { date, category, amount, note } = request.postDataJSON();
        recent = [{ id: 1, entry_date: date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'), kind: category, amount: Number(amount).toFixed(2), person: 'Fixture', note }];
        return route.fulfill({ json: { saved: true } });
      }
      return route.fulfill({ status: 405, json: { error: 'Unexpected mutation' } });
    }
    if (path === '/dashboard') {
      const amounts = gross(recent[0]?.amount);
      return route.fulfill({ json: {
        ...amounts, households: [{ id: 1, name: 'Fixture ledger' }], selected: { id: 1, name: 'Fixture ledger' },
        rows: [{ ...amounts, person_id: 1, person_name: 'Fixture', paycheck_income: '0.00', gig_income: '0.00', other_income: '0.00' }],
        income: recent, expenses: [], mileage: [], as_of: '2026-01-31',
        monthly: [{ month: january, ...amounts }], history_months: recent.length ? [january] : [],
        ongoing_month: january, previous_month: { month: '2025-12', ...gross() },
      } });
    }
      if (path === '/households/1/reminders') return route.fulfill({ json: { enabled: true, structured: true, rolling: true, reminders: [] } });
    if (path === '/benefits/household') return route.fulfill({ json: { enabled: true, state: 'ID', household_size: 1, verified_states: ['ID'] } });
    if (path === '/households/1/benefits/summary') return route.fulfill({ json: { configured: true, periods: benefits } });
    if (path === '/households/1/income-sources') return route.fulfill({ json: { sources: ['Fixture payout'] } });
    if (path === '/households/1/expense-tags') return route.fulfill({ json: { sources: [] } });
    if (path === '/households/1/recent-source-weeks') return route.fulfill({ json: { start: '2025-11-03', end: '2026-01-31', groups: [] } });
    if (path === '/households/1/history/' + january) return route.fulfill({ json: { records: recent, next_offset: null } });
    unexpected.push(path); return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(origin);
  await page.getByText('LOCAL DEMO', { exact: true }).waitFor();
  return { page, mutations, unexpected, errors, permitSave: () => { permitEntry = true; }, setBenefits: (values) => { benefits = values; } };
}

try {
  for (const [width, choice] of [[320, 'Gig work'], [1280, 'Paycheck (W-2)']]) {
    const demo = await setup(width);
    const { page, mutations, unexpected, errors } = demo;
    const button = (name) => page.getByRole('button', { name, exact: true });
    const heading = (name) => page.getByRole('heading', { name, exact: true });
    const banner = heading('Start with one record');
    const visible = (text) => page.getByText(text, { exact: true }).first().waitFor();
    await banner.waitFor();
    assert.equal(await heading('Income summary').count(), 0);
    await button('This month, No income logged so far').click();
    await button('Log income · '+january).waitFor();
    await button('Try the quick tutorial').click();
    assert.equal(await button('Continue').isDisabled(), true);
    await button(choice).click();
    await button('Continue').click();
    await visible('Sample record');
    await button('Back').click();
    await button('Continue').click();
    assert.equal(await button('Log sample payment').isDisabled(), true);
    const source = choice === 'Gig work' ? 'Sample delivery app' : 'Sample employer';
    await button('Add ' + source).click();
    await visible('Selected source: ' + source);
    await button('Log sample payment').click();
    await heading('Check recent records').waitFor();
    assert.equal(await button('Continue').isDisabled(), true);
    await button(source + ' · $120.00').click();
    await visible('Previous week · No entries');
    await button('This week · $120.00 · 1 entry').click();
    await visible(source + ' · $120.00 · Sample payment');
    await button('Continue').click();
    await visible('Total income for this month: $120.00');
    await page.getByText(/Business expenses use saved sources too/).waitFor();
    await page.getByText(/View History lets you open a month/).waitFor();
    assert.deepEqual(mutations, []);
    await button('Log my first record').click();
    await heading('Log a record').waitFor();
    const amount = page.getByRole('textbox', { name: 'Income amount ($)', exact: true });
    assert.equal(await amount.inputValue(), '');
    assert.equal(await button(choice === 'Gig work' ? 'Self-employment' : 'Paycheck (W-2)').getAttribute('aria-pressed'), 'true');

    await button('Profile').click();
    await button('Replay tutorial').click();
    await heading('Try a practice payment').waitFor();
    assert.equal(await button('Continue').isDisabled(), true);
    await button('Skip tutorial').click();
    await page.reload();
    await banner.waitFor();
    assert.equal(await button('Try the quick tutorial').count(), 0);
    assert.deepEqual(mutations, []);

    if (width === 320) {
      demo.permitSave();
      demo.setBenefits([{
        ...item, monthly_income: '0.00', amount_below: '1836.00', status: 'under_limit', reason: '',
      }]);
      await button('Log my first record').click();
      await button('Date: enter manually').click();
      await page.getByRole('textbox', { name: 'Date', exact: true }).fill('20260119');
      await button('Choose income source ▾').click();
      await button('Fixture payout').click();
      await amount.fill('.50');
      await button('Save income').click();
      await visible('Record saved.');
      await visible('$0.50 · Paycheck (W-2) · January 2026');
      await button('View saved month').click();
      await page.getByText('Fixture payout · $0.50', { exact: true }).waitFor();
      assert.deepEqual(mutations, [['POST', '/households/1/records/income', {
        person: '1', date: '20260119', category: 'paycheck', note: 'Fixture payout', amount: '.50',
      }]]);
      await button('Overview').click();
      await button('This month, $1,836.00 under so far').waitFor();
      assert.equal(await banner.count(), 0);
      await heading('Income summary').waitFor();
      demo.setBenefits([{...item, monthly_income:'500.00', amount_below:'1336.00', status:'under_limit', reason:'', mileage_missing:true}]);
      await button('Refresh').click();
      const warned = button('This month, $1,336.00 under so far, zero vehicle deduction assumed for missing household mileage');
      await warned.waitFor();
      await page.getByText(item.month+' · Household mileage missing · $0 vehicle deduction',{exact:true}).waitFor();
      await warned.click();
      await page.getByText('Missing or zero household mileage for '+item.month+': $0 vehicle deduction assumed. Other business expenses still count.',{exact:true}).waitFor();
      await button('Log mileage · '+january).waitFor();
    }
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.close();
  }
  console.log('First-run smoke: phones and desktop, both practice paths, saved-source and source/week practice, replay and skip persistence, no practice writes, saved month, and missing-vs-zero Medicaid states passed.');
} finally {
  await browser.close();
}
