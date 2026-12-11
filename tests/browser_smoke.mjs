import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const base = 'http://localhost:5051';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true,
  args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 790 }});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const button = (name) => page.getByRole('button', {name, exact:true});
  const head = (name) => page.getByRole('heading', {name, exact:true});
  const see = (text) => page.getByText(text, {exact:true}).first().waitFor();
  await page.goto(base);
  await see('LOCAL DEMO'); // Never write fixtures to an authenticated preview.
  await head('Income summary').waitFor();
  const headings = await page.getByRole('heading').allTextContents();
  assert.ok(headings.indexOf('Income summary') < headings.indexOf('Selected report'));
  assert.equal(await head('By person').count(),0);
  await button('View by person').click(); await head('By person').waitFor();
  const inactive = page.getByText('Demo No Activity', {exact:true}).locator('..');
  await inactive.getByText('No amounts to show for this period.').waitFor();
  assert.equal(await inactive.getByText('$0.00',{exact:true}).count(),0);
  const courier = page.getByText('Demo Courier', {exact:true}).locator('..');
  await courier.getByText('Paychecks (W-2)',{exact:true}).waitFor();
  await button('Hide by person').click();
  assert.equal(await button('Household settings').count(), 0);
  let profile = { enabled:true, state:'ID', household_size:3, verified_states:['ID'] };
  await page.route('**/api/v1/benefits/household', async (route) => {
    if (route.request().method() === 'POST') {
      const payload = route.request().postDataJSON();
      profile = { ...profile, state:payload.state, household_size:Number(payload.household_size) };
    }
    await route.fulfill({json:profile});
  });
  await button('Profile').click();
  await see('State: Idaho');
  await button('Change state').click();
  await page.getByRole('textbox',{name:'Search for a state'}).fill('Oregon');
  await button('Oregon').click();
  await page.getByRole('textbox',{name:'Household size',exact:true}).fill('4');
  await button('Save household settings').click();
  await see('Household settings saved.');
  assert.equal(profile.state, 'OR');
  assert.equal(profile.household_size, 4);
  await button('Rename Demo Designer').click();
  await page.getByRole('textbox',{name:'Member display name'}).fill('Renamed Designer');
  await button('Save name').click();
  await see('Name saved.');
  await button('Remove Renamed Designer').click();
  await button('Confirm removal').click();
  await see('Member removed. Their records are still saved.');
  assert.equal(await button('Remove Renamed Designer').count(),0);
  assert.equal(await button('Restore Renamed Designer').count(),0);
  await button('Restore a removed member').click();
  await button('Restore Renamed Designer').click();
  await button('Remove Renamed Designer').waitFor();
  await page.unroute('**/api/v1/benefits/household');
  await button('Overview').click();
  await head('Vehicle deduction comparison').waitFor();
  await see('Actual work expenses');
  await see('Standard mileage deduction');
  await page.getByText(/^Comparison rate: \$0\.76 per business mile/).waitFor();
  await button('Change mileage rate').click();
  await page.getByRole('textbox',{name:'Mileage rate for comparison'}).fill('.725');
  const report = page.waitForResponse(r => r.url().includes('/dashboard?') && r.url().includes('rate=.725') && r.ok());
  await button('Update comparison').click();
  const comparisonReport = await (await report).json();
  const methods = comparisonReport.vehicle_comparison;
  const actual = methods.actual.vehicle_expenses;
  const mileage = methods.mileage.vehicle_expenses;
  const largerMileage = mileage != null && (actual == null || Number(mileage) > Number(actual));
  await page.getByText(/^Comparison rate: \$0\.725 per business mile/).waitFor();
  const order = await page.getByText(/^(Actual work expenses|Standard mileage deduction)$/).allTextContents();
  assert.deepEqual(order, largerMileage
    ? ['Standard mileage deduction', 'Actual work expenses']
    : ['Actual work expenses', 'Standard mileage deduction']);
  await button('Report dates').click();
  await button('Run report').click();
  await button('Report dates').waitFor();
  await page.getByText(/^Comparison rate: \$0\.725 per business mile/).waitFor();
  await button('Manage reminders').click();
  await page.getByRole('textbox',{name:'Reminder name',exact:true}).fill('Weekly record fixture');
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  await page.getByRole('textbox',{name:'First deadline',exact:true}).fill(
    [yesterday.getFullYear(), yesterday.getMonth()+1, yesterday.getDate()]
      .map(n => String(n).padStart(2, '0')).join('-'));
  await page.getByRole('textbox',{name:'Exact source (optional)',exact:true}).fill('Expected-fixture-source');
  await button('Add reminder').click(); await see('Reminder added.');
  await page.getByText(/^Overdue since /).first().waitFor();
  await button('Skip this deadline').click(); await see('Deadline skipped.');
  await page.getByText(/^Next due /).first().waitFor();
  await button('Remove reminder').click();
  await button('Confirm reminder removal').click(); await see('Reminder removed.');
  await button('Log a record').click();
  await page.getByRole('textbox',{name:'Date',exact:true}).fill('2026-01-19');
  await page.getByRole('textbox',{name:'Income amount ($)',exact:true}).fill('.50');
  await page.getByRole('textbox',{name:'Source',exact:true}).fill('Browser cents fixture');
  await button('Save to source list').click();
  await button('Browser cents fixture ▾').waitFor();
  await button('Save income').click();
  await see('Record saved.');
  await button('Other (enter manually) ▾').click();
  await button('Browser cents fixture').click();
  await button('Browser cents fixture ▾').waitFor();
  await button('View History').click();
  await page.getByRole('button',{name:/January 2026.*Show details/i}).click();
  await see('Browser cents fixture · $0.50');
  assert.equal(await page.getByRole('button',{name:/January 2026.*Hide details/i}).count(),1);
  const external = await page.request.post(base+'/api/v1/households/1/records/income',{data:{person:'1',date:'2026-01-19',category:'gig',amount:'2.50',note:'Refresh fixture'}});
  assert.equal(external.status(),201);
  await button('Refresh').click();
  await see('Refresh fixture · $2.50');
  // Put the target past the first page and the global list of 25 recent records.
  for (let n = 0; n < 26; n++) {
    const put = await page.request.post(base + '/api/v1/households/1/records/income', {
      data: { person: '1', date: '2026-01-23', category: 'gig', amount: '2', note: 'Newer fixture ' + n },
    });
    assert.equal(put.status(), 201);
  }
  await button('Refresh').click();
  await see('Newer fixture 25 · $2.00');
  assert.equal(await page.getByText('Browser cents fixture · $0.50',{exact:true}).count(),0);
  await button('Show more records').click();
  const old = page.getByText('Browser cents fixture · $0.50',{exact:true}).locator('..');
  await old.getByRole('button',{name:'Edit',exact:true}).click();
  await page.getByRole('textbox',{name:'Edit amount ($)',exact:true}).fill('.75');
  await page.getByRole('textbox',{name:'Edit source',exact:true}).fill('Corrected fixture');
  await button('Save changes').click();
  await see('Record updated.');
  const updated = page.getByText('Corrected fixture · $0.75',{exact:true}).locator('..');
  await updated.getByRole('button',{name:'Remove',exact:true}).click();
  const refreshedAfterRemove = page.waitForResponse(r => r.url().includes('/history/2026-01?') && r.url().includes('offset=25') && r.ok());
  await button('Confirm removal').click();
  await refreshedAfterRemove;
  await see('Record removed.');
  await see('Refresh fixture · $2.50');
  await updated.waitFor({ state:'detached' });
  await button('Recent records').click();
  const record = page.getByText('Newer fixture 25 · $2.00',{exact:true}).locator('../..');
  await record.getByRole('button',{name:'Remove',exact:true}).click();
  await record.getByRole('button',{name:'Confirm removal',exact:true}).click();
  await see('Record removed.');
  assert.equal(await page.getByText('Newer fixture 25 · $2.00',{exact:true}).count(),0);
  await button('Documents').click();
  await head('Forms and documents').waitFor();
  await page.getByRole('link',{name:'Find your state Medicaid agency'}).waitFor();
  assert.equal(await button('Refresh').count(),0);
  assert.equal(await button('Add sample PDF').count(),0);
  assert.equal(await button('Dark').count(),0);
  await button('Overview').click();
  await button('Dark').click(); assert.equal(await button('Dark').getAttribute('aria-pressed'),'true');
  await button('View History').click();
  assert.equal(await button('Dark').count(),0);
  await button('Overview').click();
  assert.equal(await button('Dark').getAttribute('aria-pressed'),'true');
  await page.reload(); await head('Income summary').waitFor();
  assert.equal(await button('Dark').getAttribute('aria-pressed'),'true');
  await button('Manual estimate').click(); await button('Choose your state').click();
  await page.getByRole('textbox',{name:'Search for a state'}).fill('Id');
  await button('Idaho').click();
  await page.getByRole('textbox',{name:'Month (YYYY-MM)'}).fill('2026-11');
  await page.getByRole('textbox',{name:'Medicaid household size'}).fill('1');
  const income = page.getByRole('textbox',{name:'Countable monthly income ($)'});
  await income.fill('1500');
  let unblock; let routed;
  const waiting = new Promise(resolve => {routed=resolve});
  const hold = new Promise(resolve => {unblock=resolve});
  await page.route('**/api/v1/benefits/medicaid',async route=>{routed(); await hold; await route.continue();});
  await button('Compare manual estimate').click(); await waiting;
  await income.fill('2000'); unblock();
  await page.waitForResponse(r=>r.url().endsWith('/benefits/medicaid'));
  await page.waitForTimeout(200);
  assert.equal(await page.getByText('Manual estimate · Idaho',{exact:true}).count(),0);
  await button('Compare manual estimate').click();
  await see('Manual estimate · Idaho'); await see('$164.00 over per month');
  for(const width of [320,360,768,1280]){
    await page.setViewportSize({width,height:790});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth), 'overflow at '+width);
  }
  assert.deepEqual(errors,[]);
  console.log('Browser: overview, report, cents entry, history refresh, deletion, forms, theme persistence, stale Medicaid request, four widths passed');
} finally {
  await browser.close();
}
