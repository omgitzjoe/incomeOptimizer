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
    const expenses = [expenseRecord(44, 'Gas', 'Receipt one', '24'), expenseRecord(43, 'Gas', 'Receipt two', '23'), expenseRecord(42, 'gas', 'Receipt three', '22'), expenseRecord(41, 'Gas', 'Receipt four', '21'), expenseRecord(33, 'Car insurance', 'December', '23')];
    const mileage = [{person_id: 1, person:'Fixture', week_ending:'2026-12-20', work_miles:'5', total_miles:'10', business_use_pct:'50.00'}];
    const removed = [], errors = [], unexpected = [];
    const page = await browser.newPage({ viewport:{width,height:840} });
    await page.clock.install({time:new Date('2026-12-27T12:00:00Z')});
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
        if (path === '/households/1/recent-source-weeks') {
          const which=url.searchParams.get('kind'), rows=which==='income'?income:expenses;
          const source=r=>(r.tag||r.note).toLowerCase();
          const week=r=>r.entry_date>='2026-12-21'?'2026-12-21':'2026-12-14';
          const weeks=Array.from({length:13},(_,i)=>{const d=new Date('2026-12-21T00:00Z'); d.setUTCDate(d.getUTCDate()-7*i);return d.toISOString().slice(0,10);});
          const sum=rows=>rows.reduce((a,r)=>a+Number(r.amount),0).toFixed(2);
          if(url.searchParams.has('week')){
            const matching=rows.filter(r=>source(r)===url.searchParams.get('source')&&week(r)===url.searchParams.get('week'));
            const offset=Number(url.searchParams.get('offset')||0);
            return route.fulfill({json:{records:matching.slice(offset,offset+2),next_offset:matching.length>offset+2?offset+2:null}});
          }
          const groups=[...new Set(rows.map(source))].map(key=>{
            const rs=rows.filter(r=>source(r)===key);
            return {source:key,label:rs[0].tag||rs[0].note,category:rs[0].kind,total:sum(rs),count:rs.length,
              weeks:weeks.map(w=>{const ws=rs.filter(r=>week(r)===w);return {week:w,total:sum(ws),count:ws.length};})};
          });
          return route.fulfill({json:{start:weeks[12],end:'2026-12-27',groups}});
        }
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
    const door=button('DoorDash, Self-employment, $30.00, 2 entries');
    await door.waitFor();
    assert.equal(await door.getAttribute('aria-expanded'),'false');
    assert.equal(await page.getByText('DoorDash · $20.00',{exact:true}).count(),0);
    await door.click();
    await page.getByText('No entries',{exact:true}).first().waitFor();
    assert.equal(await page.getByText('doordash · $10.00',{exact:true}).count(),0);
    await page.getByRole('button',{name:/Dec 14, 2026.*10.00, 1 entry/}).click();
    await page.getByText('doordash · $10.00',{exact:true}).waitFor();
    assert.equal(await page.getByText('DoorDash · $20.00',{exact:true}).count(),0);
    await button('Remove').click();
    await button('Confirm removal').click();
    await page.getByText('Record removed.',{exact:true}).waitFor();
    await button('DoorDash, Self-employment, $20.00, 1 entry').waitFor();
    assert.deepEqual(removed,[{entry:'2', confirm:'yes'}]);
    await button('Business expense').click();
    const gas=button('Gas, Vehicle, $40.00, 4 entries');
    await gas.waitFor();
    assert.equal(await gas.getAttribute('aria-expanded'),'false');
    await gas.click();
    const gasWeek=page.getByRole('button',{name:/Dec 21, 2026.*40.00, 4 entries/});
    await gasWeek.waitFor();
    assert.equal(await page.getByText('Gas · Receipt one · $10.00',{exact:true}).count(),0);
    await gasWeek.click();
    await page.getByText('Gas · Receipt one · $10.00',{exact:true}).waitFor();
    assert.equal(await page.getByText('gas · Receipt three · $10.00',{exact:true}).count(),0);
    await button('Load more entries').click();
    await page.getByText('gas · Receipt three · $10.00',{exact:true}).waitFor();
    await page.getByText('Gas · Receipt four · $10.00',{exact:true}).waitFor();
    await button('Car insurance, Vehicle, $10.00, 1 entry').waitFor();
    await button('Mileage').click();
    await heading('Fixture').waitFor();
    await page.getByText('Fixture · Week ending 2026-12-20',{exact:true}).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('Recent groups: collapsed source totals, week totals and empty weeks, paged details, exact removal, mileage, and responsive layouts passed.');
} finally {
  await browser.close();
}
