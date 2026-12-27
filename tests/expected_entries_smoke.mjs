// Run against the compiled web UI on a local static server (5052).
// All API data and writes are synthetic; no actual household or database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:5052';
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless:true, args:['--no-sandbox'] });
try {
  const page = await browser.newPage({viewport:{width:360,height:840}});
  const warnings = [], records = [], mutations = [], errors = [], unexpected = [];
  const today = '2026-12-27';
  await page.clock.install({ time: new Date('2026-12-27T12:00:00Z') });
  page.on('pageerror', error => errors.push(error.message));
  const money = {gross:'10.00',business_expenses:'0.00',net:'10.00'};
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { unexpected.push(url.origin); return route.abort(); }
    if (!url.pathname.startsWith('/api/v1/')) return route.continue();
    const path = url.pathname.slice('/api/v1'.length);
    if (request.method() === 'POST') {
      const fields = request.postDataJSON();
      mutations.push([path,fields]);
      if (path === '/households/1/reminders') {
        warnings.push({...fields,id:warnings.length+1,person_id:1,person:'Fixture',status:'due_today',rolling:true,due:today,open_due:today,first_due:today});
        return route.fulfill({status:201,json:{saved:true}});
      }
      if (/^\/households\/1\/reminders\/\d+\/skip$/.test(path)) {
        assert.equal(fields.due,today);
        const index=Number(path.split('/')[4])-1;
        warnings[index] = {...warnings[index],status:'upcoming',due:'2027-03-26',open_due:null};
        return route.fulfill({json:{saved:true}});
      }
      if (path === '/households/1/records/expense') {
        records.push(fields);
        return route.fulfill({status:201,json:{saved:true}});
      }
      if (path === '/households/1/reminders/1/remove') {
        assert.equal(fields.confirm,'yes');
        warnings.splice(warnings.findIndex(row => row.id === 1),1);
        return route.fulfill({json:{saved:true}});
      }
    } else {
      if (path === '/dashboard') return route.fulfill({json:{
        ...money, households:[{id:1,name:'Synthetic'}], selected:{id:1,name:'Synthetic'},
        rows:[{...money,person_id:1,person_name:'Fixture',paycheck_income:'10.00',gig_income:'0.00',other_income:'0.00'}],
        income:[{id:9,entry_date:'2026-12-01',note:'Fixture paycheck',kind:'paycheck',amount:'10.00',person:'Fixture'}],
        expenses:[],mileage:[],as_of:today,monthly:[],history_months:[],
      }});
      if (path === '/benefits/household') return route.fulfill({json:{enabled:true,state:'ID',household_size:1,verified_states:['ID']}});
      if (path === '/households/1/benefits/summary') return route.fulfill({json:{configured:false,periods:[]}});
      if (path === '/households/1/reminders') return route.fulfill({json:{enabled:true,structured:true,rolling:true,reminders:warnings}});
      if (path === '/households/1/expense-tags') return route.fulfill({json:{sources:['Car insurance']}});
      if (path === '/households/1/recent-source-weeks') return route.fulfill({json:{start:'2026-09-28',end:today,groups:[]}});
      if (path === '/households/1/income-sources') return route.fulfill({json:{sources:['Fixture payroll']}});
    }
    unexpected.push(path); return route.fulfill({status:404,json:{}});
  });
  const button = name => page.getByRole('button',{name,exact:true});
  const heading = name => page.getByRole('heading',{name,exact:true});
  const see = text => page.getByText(text,{exact:true}).first().waitFor();
  await page.goto(origin);
  await heading('Income summary').waitFor();
  assert.equal(await heading('Records to review').count(),0);
  await button('Profile').click();
  await heading('Recurring entries').waitFor();
  await button('Add expected entry').click();
  assert.equal(await button('Save expected entry').isDisabled(),true);
  await button('Choose expense source ▾').click();
  await button('Car insurance').click();
  await button('Every 3 months').click();
  assert.equal(await page.getByRole('textbox',{name:'First expected date',exact:true}).count(),0);
  await button('Save expected entry').click();
  await see('Expected entry saved.');
  assert.deepEqual(mutations[0],['/households/1/reminders',{person:'1',kind:'expense',record_category:'vehicle',matching_note:'Car insurance',label:'Car insurance',cadence:'quarterly'}]);
  await button('Add expected entry').click();
  await button('Income').click();
  await button('Choose income source ▾').click();
  await button('Fixture payroll').click();
  await button('Every 2 weeks').click();
  await button('Save expected entry').click();
  await see('Fixture payroll · Fixture');
  assert.deepEqual(mutations[1],['/households/1/reminders',{person:'1',kind:'income',record_category:'paycheck',matching_note:'Fixture payroll',label:'Fixture payroll',cadence:'biweekly'}]);
  await button('Overview').click();
  await heading('Records to review').waitFor();
  await see('Car insurance · Fixture');
  await see('Fixture payroll · Fixture');
  await button('Log Car insurance').click();
  await heading('Log a record').waitFor();
  assert.equal(await button('Business expense').getAttribute('aria-pressed'),'true');
  assert.equal(await button('Vehicle').getAttribute('aria-pressed'),'true');
  await button('Car insurance ▾').waitFor();
  assert.equal(await page.getByRole('textbox',{name:'Expense amount ($)',exact:true}).inputValue(),'');
  await button('Date: '+today).waitFor();
  await page.getByRole('textbox',{name:'Expense amount ($)',exact:true}).fill('123.45');
  await button('Overview').click();
  await button('Log Car insurance').click();
  await see('Finish your current draft first, then reopen the expected entry.');
  assert.equal(await page.getByRole('textbox',{name:'Expense amount ($)',exact:true}).inputValue(),'123.45');
  await button('Overview').click();
  await page.getByRole('button',{name:'Not needed this time: Car insurance',exact:true}).click();
  await page.getByText('Car insurance · Fixture',{exact:true}).waitFor({state:'detached'});
  await see('Fixture payroll · Fixture');
  await page.getByRole('button',{name:'Not needed this time: Fixture payroll',exact:true}).click();
  await heading('Records to review').waitFor({state:'detached'});
  assert.deepEqual(records,[]);
  assert.deepEqual(mutations[2],['/households/1/reminders/1/skip',{due:today}]);
  assert.deepEqual(mutations[3],['/households/1/reminders/2/skip',{due:today}]);
  await button('Profile').click();
  await see('Car insurance · Fixture');
  await button('Stop checking Car insurance').click();
  await button('Remove expected entry').click();
  await page.getByText('Car insurance · Fixture',{exact:true}).waitFor({state:'detached'});
  await see('Fixture payroll · Fixture');
  assert.deepEqual(mutations.map(([path])=>path),['/households/1/reminders','/households/1/reminders','/households/1/reminders/1/skip','/households/1/reminders/2/skip','/households/1/reminders/1/remove']);
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
  for (const width of [320,360,1280]) {
    await page.setViewportSize({width,height:840});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  }
  console.log('Expected-entry smoke: add quarterly expense and biweekly income rules, warning, prefilled draft, draft protection, skip and remove with no phantom expense passed.');
} finally { await browser.close(); }
