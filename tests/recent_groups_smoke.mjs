// Compile frontend/dist and serve via a local static server on port 5052.
// Synthetic dashboard and request fixtures; never accesses a live ledger.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:5052';
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true, args: ['--no-sandbox'] });
const incomeRecord = (id, note, day, amount) => ({ id, note, entry_date: '2026-12-' + day, amount, kind: 'gig', person: 'Fixture' });
const expenseRecord = (id, tag, note, day) => ({ id, tag, note, entry_date: '2026-12-' + day, amount: '10.00', kind: 'vehicle', person: 'Fixture' });
try {
  for (const width of [320, 1280]) {
    let income = [incomeRecord(4, 'DoorDash', '24', '20.00'), incomeRecord(3, 'Spark', '23', '15.00'), incomeRecord(2, 'doordash', '15', '10.00')];
    const expenses = [expenseRecord(44, 'Gas', 'Receipt one', '24'), expenseRecord(33, 'Car insurance', 'December', '23'), expenseRecord(22, 'gas', 'Receipt two', '14')];
    const mileage = [{person_id: 1, person:'Fixture', week_ending:'2026-12-20', work_miles:'5', total_miles:'10', business_use_pct:'50.00'}];
    const removed = [], errors = [], unexpected = [];
    const page = await browser.newPage({ viewport:{width,height:840} });
    page.on('pageerror', error => errors.push(error.message));
    const money = { gross:'45.00', business_expenses:'20.00', net:'25.00' };
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) { unexpected.push(url.origin); return route.abort(); }
      if (!url.pathname.startsWith('/api/v1/')) return route.continue();
      const path = url.pathname.slice('/api/v1'.length);
      if (request.method() === 'POST' && path === '/households/1/records/income/remove') {
        removed.push(request.postDataJSON());
        income = income.filter(row => row.id !== Number(request.postDataJSON().entry));
        return route.fulfill({ json:{removed:true} });
      }
      if (request.method() === 'GET') {
        if (path === '/dashboard') return route.fulfill({ json:{
          ...money, households:[{id:1,name:'Synthetic'}], selected:{id:1,name:'Synthetic'},
          rows:[{...money, person_id:1, person_name:'Fixture', paycheck_income:'0.00', gig_income:'45.00', other_income:'0.00'}],
          income, expenses, mileage, as_of:'2026-12-25', monthly:[], history_months:[],
        } });
        if (path === '/benefits/household') return route.fulfill({json:{enabled:true,state:'ID',household_size:1}});
        if (path === '/households/1/benefits/summary') return route.fulfill({json:{configured:false,periods:[]}});
        if (path === '/households/1/reminders') return route.fulfill({json:{reminders:[]}});
      }
      unexpected.push(path); return route.fulfill({status:404,json:{}});
    });
    const button = name => page.getByRole('button',{name,exact:true});
    const heading = name => page.getByRole('heading',{name,exact:true});
    await page.goto(origin);
    await heading('Income summary').waitFor();
    await button('Recent records').click();
    const group = heading('DoorDash').locator('../..');
    await group.getByText('DoorDash · $20.00',{exact:true}).waitFor();
    await group.getByText('doordash · $10.00',{exact:true}).waitFor();
    assert.equal(await group.getByText('Spark · $15.00',{exact:true}).count(),0);
    await group.getByText('doordash · $10.00',{exact:true}).locator('../..').getByRole('button',{name:'Remove',exact:true}).click();
    await button('Confirm removal').click();
    await page.getByText('Record removed.',{exact:true}).waitFor();
    await group.getByText('doordash · $10.00',{exact:true}).waitFor({state:'detached'});
    assert.deepEqual(removed,[{entry:'2', confirm:'yes'}]);
    await button('Business expense').click();
    const gas = heading('Gas').locator('../..');
    await gas.getByText('Gas · Receipt one · $10.00',{exact:true}).waitFor();
    await gas.getByText('gas · Receipt two · $10.00',{exact:true}).waitFor();
    await heading('Car insurance').waitFor();
    await button('Mileage').click();
    await heading('Fixture').waitFor();
    await page.getByText('Fixture · Week ending 2026-12-20',{exact:true}).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('Recent groups: source, expense tag, mileage, removal by exact ID, phone and desktop passed.');
} finally {
  await browser.close();
}
