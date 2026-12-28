// Serve the synthetic web build on 127.0.0.1:5053. Never use a live account.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true, args: ['--no-sandbox'] });
const folder = mkdtempSync(join(tmpdir(), 'io-print-smoke-'));
const origin = 'http://127.0.0.1:5053';
const totals = { gross: '400.00', business_expenses: '40.00', net: '360.00' };
const statement = {
  ...totals, mileage_missing: true, month: '2026-02', start: '2026-02-01', end: '2026-02-18', partial: true,
  income: [{ kind: 'paycheck', label: 'Example & Co <script>fixture only</script>', amount: '200.00' },
    ...Array.from({ length: 80 }, (_, n) => ({ kind: 'gig', label: 'Gig source ' + String(n + 1).padStart(2, '0'), amount: '2.50' }))],
  expenses: [{ kind: 'vehicle', label: 'Fuel', amount: '80.00' }], recorded_expenses: '80.00',
  work_miles: '30.00', total_miles: '60.00',
};

try {
  for (const width of [320, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, colorScheme: width === 320 ? 'dark' : 'light' });
    const errors = [];
    const statements = [];
    const unexpected = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => { window.__testPrints = 0; window.print = () => { window.__testPrints++; }; });
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) { unexpected.push(url.origin); return route.abort(); }
      if (!url.pathname.startsWith('/api/v1/')) return route.continue();
      const path = url.pathname.slice('/api/v1'.length);
      if (request.method() !== 'GET') {
        unexpected.push(request.method() + ' ' + path);
        return route.fulfill({ status: 405, json: {} });
      }
      if (path === '/dashboard') return route.fulfill({ json: {
        ...totals, households: [{ id: 1, name: 'Private fixture household' }],
        selected: { id: 1, name: 'Private fixture household' }, income: [{ id: 1 }],
        expenses: [], mileage: [], monthly: [{ ...totals, month: '2026-02' }, { ...totals, month: '2026-01' }],
        history_months: ['2026-01', '2026-02'], partial_month: '2026-02', as_of: '2026-02-18',
      } });
      if (path === '/households/1/reminders') return route.fulfill({ json: { enabled: true, structured: true, rolling: true, reminders: [] } });
      if (path === '/benefits/household') return route.fulfill({ json: { enabled: false, state: null, household_size: null, verified_states: [] } });
      if (path === '/households/1/history/2026-02/summary') {
        statements.push(url.searchParams.get('end'));
        if (width === 320 && statements.length === 1) return route.fulfill({ status: 503, json: { error: 'Fixture failure. Try again.' } });
        return route.fulfill({ json: statement });
      }
      if (path === '/households/1/history/2026-01/summary') {
        return route.fulfill({ json: {
          ...statement, month: '2026-01', start: '2026-01-01', end: '2026-01-31', partial: false,
          gross: '0', business_expenses: '0', net: '0', mileage_missing: false, income: [], expenses: [], work_miles: null, total_miles: null,
        } });
      }
      unexpected.push(path);
      return route.fulfill({ status: 404, json: {} });
    });
    await page.goto(origin);
    await page.getByText('LOCAL DEMO', { exact: true }).waitFor();
    const button = (name) => page.getByRole('button', { name, exact: true });
    await button('View History').click();
    await page.getByRole('heading', { name: 'Monthly history', exact: true }).waitFor();
    const summaries = page.getByRole('button', { name: /^Printable summary/ });
    assert.equal(await summaries.count(), 2);
    await button('Printable summary for February 2026 · Partial month').click();
    if (width === 320) {
      await page.getByRole('alert').filter({ hasText: 'Fixture failure. Try again.' }).waitFor();
      assert.equal(await button('Print / Save as PDF').isDisabled(), true);
      await button('Retry').click();
    }
    await page.getByRole('heading', { name: 'Income by source', exact: true }).waitFor();
    await page.getByText('Missing or zero mileage: $0 vehicle deduction assumed for affected members. Recorded nonvehicle business expenses still count.',{exact:true}).waitFor();
    assert.equal(await page.getByText('Gig source 80', { exact: true }).count(), 1);
    assert.equal(await page.getByText('Example & Co <script>fixture only</script>', { exact: true }).count(), 1);
    assert.equal(await page.getByText('February 2026', { exact: true }).count(), 1);
    assert.equal(await page.getByText(/Partial month/).count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await button('Print / Save as PDF').click();
    assert.equal(await page.evaluate(() => window.__testPrints), 1);
    if (width === 1280 && process.env.VERIFY_PRINT_PDF === '1') {
      const path = join(folder, 'sample.pdf');
      await page.pdf({ path, format: 'Letter' });
      const printed = execFileSync('pdftotext', [path, '-'], { encoding: 'utf8' });
      assert.match(printed, /Monthly income summary/);
      assert.match(printed, /Gig source 80/);
      assert.match(printed, /Recorded mileage/);
      assert.match(printed, /\$360\.00/);
      assert.doesNotMatch(printed, /Back to history|Print \/ Save as PDF|Private fixture household|Use your browser/);
      assert.ok(printed.split('\f').filter((p) => p.trim()).length > 1);
    }
    await button('Back to history').click();
    await button('Printable summary for January 2026').click();
    await page.getByText('No records to print for this month.', { exact: true }).waitFor();
    assert.equal(await button('Print / Save as PDF').isDisabled(), true);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(statements, width === 320 ? ['2026-12-31', '2026-12-31'] : ['2026-12-31']);
    await page.close();
  }
  console.log('Printable summary: 320px dark / 1280px light, retry, partial month, safe source labels, empty month, print action, and no writes passed.');
} finally {
  await browser.close();
  rmSync(folder, { recursive: true, force: true });
}
