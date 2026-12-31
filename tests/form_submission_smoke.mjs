// Browser regression suite. All auth and financial data are fictional and
// intercepted locally; never point this test at a real deployment.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true, args: ['--no-sandbox'] });
const demo = 'http://127.0.0.1:5052';
const authApp = 'http://127.0.0.1:5054';
const fakeSupabase = 'https://keyboard-fixture.supabase.co';
const today = '2026-12-27', month = '2026-12', week = '2026-12-21';
const fixture = { id: 1, name: 'Fixture' };
const baseRecord = { id: 1, entry_date: today, note: 'Starting income', kind: 'paycheck', amount: '100.00', person: 'Fixture' };
const money = (n) => n.toFixed(2);
const amount = rows => rows.reduce((total, row) => total + Number(row.amount), 0);
const totals = (income, expenses) => ({ gross: money(amount(income)), business_expenses: money(amount(expenses)), net: money(amount(income) - amount(expenses)) });
const dashboard = (income, expenses, mileage = []) => {
  const values = totals(income, expenses);
  return { ...values, households:[fixture], selected:fixture, rows:[{ ...values, person_id:1, person_name:'Fixture', paycheck_income:values.gross, gig_income:'0.00', other_income:'0.00' }],
    income, expenses, mileage, as_of:today, monthly:[{month,...values}], history_months:[month], ongoing_month:month,
    previous_month:{month:'2026-11',...totals([],[])}, year_to_date_average:values, trailing_average:values };
};
function controls(page) {
  return { button: name => page.getByRole('button',{name,exact:true}),
    field: name => page.getByLabel(name,{exact:true}),
    see: text => page.getByText(text,{exact:true}).first().waitFor() };
}
async function authTest() {
  const page = await browser.newPage();
  const calls = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const { button, field, see } = controls(page);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), request = route.request();
    if (url.origin === fakeSupabase) {
      const headers = {'access-control-allow-origin':authApp,'access-control-allow-methods':'GET,POST,PUT,OPTIONS',
        'access-control-allow-headers':'*','access-control-max-age':'0'};
      if (request.method() === 'OPTIONS') return route.fulfill({status:204,headers});
      calls.push([url.pathname, request.postDataJSON()]);
      if (url.pathname === '/auth/v1/token') return route.fulfill({status:400,headers,json:{code:'invalid_credentials', message:'Invalid login credentials'}});
      if (url.pathname === '/auth/v1/recover') return route.fulfill({status:200,headers,json:{}});
      if (url.pathname === '/auth/v1/verify') return route.fulfill({status:400,headers,json:{code:'otp_expired',message:'Fixture code expired'}});
      if (url.pathname === '/auth/v1/signup') return route.fulfill({status:200,headers,json:{id:'00000000-0000-4000-8000-000000000001',aud:'authenticated',email:'fixture@example.test',user_metadata:{},app_metadata:{},created_at:today}});
      return route.fulfill({status:404,headers,json:{message:'Unexpected auth request'}});
    }
    if (url.origin !== authApp || url.pathname.startsWith('/api/')) return route.abort();
    return route.continue();
  });
  await page.goto(authApp);
  await field('Email address').fill('fixture@example.test');
  await field('Email address').press('Enter');
  assert.equal(calls.length,0,'Incomplete login must not submit');
  await field('Password').fill('fixture-password');
  await field('Password').press('Enter');
  await see('Could not sign in. Check your email and password, or reset your password.');
  assert.equal(calls.filter(([p])=>p==='/auth/v1/token').length,1);
  await button('Forgot password?').click();
  await field('Email address').press('Enter');
  await see('Enter your reset code');
  await field('Email code (6 digits)').fill('123456');
  await field('Email code (6 digits)').press('Enter');
  await see('That code was not accepted. Use the newest email or request a fresh code.');
  assert.equal(calls.filter(([p])=>p==='/auth/v1/recover').length,1);
  assert.equal(calls.filter(([p])=>p==='/auth/v1/verify').length,1);
  await button('Back to sign in').click();
  await button('Create an account').click();
  await field('New password').fill('fictional-password');
  await field('Confirm new password').fill('mismatch');
  await field('Confirm new password').press('Enter');
  assert.equal(calls.filter(([p])=>p==='/auth/v1/signup').length,0);
  await field('Confirm new password').fill('fictional-password');
  await field('Confirm new password').press('Enter');
  await see('Verify your email');
  assert.equal(calls.filter(([p])=>p==='/auth/v1/signup').length,1);
  assert.deepEqual(errors,[]);
  await page.close();
}
async function businessReviewTest() {
  const page = await browser.newPage();
  await page.clock.install({time:new Date(today+'T12:00Z')});
  const {button, see} = controls(page);
  const loss={month,as_of:today,ongoing:true,status:'not_enough_info',reason:'review_business_loss',
    monthly_income:null,monthly_limit:'1836.00',amount_below:null,amount_over:null,source_url:null,effective_month:null,
    loss_members:[{person_id:2,person_name:'Review member'}], review_alerts:[{kind:'business_loss',token:'fixture-token',dismissed:false}], review_estimate:{status:'under_limit',monthly_income:'100.00',monthly_limit:'1836.00',amount_below:'1736.00',reason:''}};
  const under={...loss,month:'2026-11',as_of:'2026-11-30',ongoing:false,status:'under_limit',reason:'',loss_members:[],review_alerts:[],review_estimate:null,monthly_income:'100.00',amount_below:'1736.00'};
  const over={...under,month:'2026-10',as_of:'2026-10-31',status:'over_limit',monthly_income:'2000.00',amount_over:'164.00',amount_below:null};
  const requestFilters=[];
  const record={id:99,entry_date:today,note:'',tag:'Review expense',kind:'work',amount:'200.00',person:'Review member'};
  const gig={id:98,entry_date:today,note:'Review gig',kind:'gig',amount:'100.00',person:'Review member'};
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if (url.origin!==demo) return route.abort();
    if (!url.pathname.startsWith('/api/v1/')) return route.continue();
    const path=url.pathname.slice('/api/v1'.length);
    if(path==='/dashboard') {
      const d=dashboard([baseRecord],[]);
      d.rows.push({...d.rows[0],person_id:2,person_name:'Review member'});
      d.monthly=[over,under,loss].map(b=>({...totals([baseRecord],[]),month:b.month,benefits:b}));
      d.history_months=d.monthly.map(m=>m.month);
      return route.fulfill({json:d});
    }
    if(path==='/benefits/household') return route.fulfill({json:{enabled:true,state:'ID',household_size:1,verified_states:['ID']}});
    if(path==='/households/1/benefits/summary') return route.fulfill({json:{configured:true,periods:[under,loss]}});
    if(path==='/households/1/benefits/review') {
      const request=route.request().postDataJSON();
      assert.equal(request.kind,'business_loss');
      assert.equal(request.month,month);
      assert.equal(request.token,'fixture-token');
      loss.review_alerts[0].dismissed=request.action==='dismiss';
      return route.fulfill({json:{configured:true,periods:[under,loss]}});
    }
    if(path==='/households/1/reminders') return route.fulfill({json:{enabled:true,reminders:[]}});
    if(path==='/households/1/history/'+month){
      const kind=url.searchParams.get('kind');
      requestFilters.push([url.searchParams.get('person'),kind,url.searchParams.get('business_only'),url.searchParams.get('end')]);
      return route.fulfill({json:{records:kind==='expense'?[record]:[gig],next_offset:null}});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto(demo);
  await button('This month, $1,736.00 under so far, estimate excludes unresolved business losses').waitFor();
  await button('Review business loss · 2026-12').click();
  await see('Review business records · December 2026');
  await see('Review member');
  await see('Review expense · $200.00');
  await button('Self-employment income').click();
  await see('Review gig · $100.00');
  assert.ok(requestFilters.some(([person,kind,filter,end])=>person==='2'&&kind==='expense'&&filter===null&&end===today));
  assert.ok(requestFilters.some(([person,kind,filter,end])=>person==='2'&&kind==='income'&&filter==='1'&&end===today));
  await button('View all monthly history').click();
  await see('Net income');
  await see('Gross $100.00 · Business expenses $0.00');
  await see('✓ Under benchmark');
  await see('× Over benchmark');
  await button('Review affected records').click();
  await see('Review business records · December 2026');
  await button('Back to Medicaid check').click();
  await button('This month, $1,736.00 under so far, estimate excludes unresolved business losses').waitFor();
  await button('Dismiss Business loss · 2026-12').click();
  await button('Show dismissed (1)').waitFor();
  assert.equal(await button('Review business loss · 2026-12').count(),0);
  await page.reload();
  await button('Show dismissed (1)').click();
  await button('Restore Business loss · 2026-12').click();
  await button('Review business loss · 2026-12').waitFor();
  await page.close();
}

async function ledgerTest() {
  const page = await browser.newPage({viewport:{width:360,height:840}});
  await page.clock.install({time:new Date(today+'T12:00Z')});
  const { button, field, see } = controls(page);
  const savedExpenses = {vehicle:[],work:[]};
  let income = [baseRecord], expenses = [], mileage = [], nextId = 2, profile = {enabled:true,state:'ID',household_size:1,verified_states:['ID','OR']};
  const mutations = [], errors = [], unexpected = [];
  const savedSources = {paycheck:['Starting income'],gig:[],other:[]};
  let failedRefresh = false;
  let failNextDashboard = false;
  page.on('pageerror', error=>errors.push(error.message));
  await page.route('**/*', async route => {
    const r = route.request(), url = new URL(r.url());
    if (url.origin !== demo) { unexpected.push(url.origin); return route.abort(); }
    if (!url.pathname.startsWith('/api/v1/')) return route.continue();
    const p = url.pathname.slice('/api/v1'.length);
    if (r.method() === 'POST') {
      const f = r.postDataJSON();
      mutations.push([p,f]);
      const match = p.match(/^\/households\/1\/records\/(income|expense|mileage)(?:\/(update|remove))?$/);
      if (match) {
        const [,kind,action] = match;
        if (kind==='income' && action!=='remove' && !savedSources[f.category]?.includes(f.note))
          return route.fulfill({status:400,json:{error:'Choose a saved income source.'}});
        if (kind==='expense' && action!=='remove' && !savedExpenses[f.category]?.includes(f.tag))
          return route.fulfill({status:400,json:{error:'Choose a saved expense source.'}});
        const records=kind==='income'?income:kind==='expense'?expenses:mileage;
        if (action==='remove') records.splice(records.findIndex(row=>row.id===Number(f.entry)),1);
        else if (action==='update') Object.assign(records.find(row=>row.id===Number(f.entry)),{amount:money(Number(f.amount)),note:f.note,kind:f.category});
        else if (kind==='mileage') mileage.push({person_id:1,week_ending:f.date,work_miles:f.work_miles,total_miles:f.total_miles,person:'Fixture',business_use_pct:'50.00'});
        else {
          if (kind==='expense' && expenses.some(row=>row.amount===money(Number(f.amount))) && f.confirm_duplicate!=='yes')
            return route.fulfill({status:409,json:{code:'POSSIBLE_DUPLICATE_EXPENSE',error:'Similar fixture expense.'}});
          records.push({id:nextId++,entry_date:f.date,kind:f.category,note:f.note,tag:f.tag,person:'Fixture',amount:money(Number(f.amount))});
        }
        if (failNextDashboard) { failedRefresh=true; failNextDashboard=false; }
        await new Promise(resolve=>setTimeout(resolve,150)); // Hold the submit lock during a rapid Enter repeat.
        return route.fulfill({status:201,json:{saved:true,updated:true,removed:true}});
      }
      if (p==='/households/1/income-sources') {
        savedSources[f.category].push(f.name);
        return route.fulfill({json:{name:f.name}});
      }
      if (p==='/households/1/expense-tags') {
        savedExpenses[f.category].push(f.name);
        return route.fulfill({json:{name:f.name}});
      }
      if (p==='/benefits/household') {profile={...profile,state:f.state,household_size:Number(f.household_size)};return route.fulfill({json:profile});}
      if (p==='/benefits/medicaid') return route.fulfill({json:{monthly_income:money(Number(f.monthly_income)),monthly_limit:'1836.00',amount_over:'0.00',status:'under_limit',reason:'',month:f.month,source_url:null,effective_month:null}});
    } else {
      if (p==='/dashboard') {
        if (failedRefresh) {failedRefresh=false;return route.fulfill({status:503,json:{error:'Fixture unavailable'}});}
        return route.fulfill({json:dashboard(income,expenses,mileage)});
      }
      if (p==='/benefits/household') return route.fulfill({json:profile});
      if (p==='/households/1/benefits/summary') {
        const value=amount(income)-amount(expenses);
        return route.fulfill({json:{configured:true,periods:[{month,as_of:today,ongoing:true,status:'under_limit',reason:'',monthly_income:money(value),monthly_limit:'1836.00',amount_below:money(1836-value),amount_over:'0.00',source_url:null,effective_month:null}]}});
      }
      if (p==='/households/1/reminders') return route.fulfill({json:{enabled:true,reminders:[]}});
      if (p==='/households/1/income-sources') return route.fulfill({json:{sources:savedSources[url.searchParams.get('category')]||[]}});
      if (p==='/households/1/expense-tags') return route.fulfill({json:{sources:savedExpenses[url.searchParams.get('category')]||[]}});
      if (p==='/households/1/history/'+month) return route.fulfill({json:{records:url.searchParams.get('kind')==='expense'?expenses:income,next_offset:null}});
      if (p==='/households/1/recent-source-weeks') {
        const rows=url.searchParams.get('kind')==='income'?income:expenses;
        const name=r=>(r.tag||r.note);
        const groups=[...new Set(rows.map(name))].map(label=>{
          const rs=rows.filter(r=>name(r)===label);
          return {category:rs[0].kind,source:label.toLowerCase(),label,total:money(amount(rs)),count:rs.length,weeks:[{week,total:money(amount(rs)),count:rs.length}]};
        });
        return route.fulfill({json:{start:'2026-09-28',end:today,groups}});
      }
    }
    unexpected.push(p);return route.fulfill({status:404,json:{}});
  });
  const selected = label => page.getByRole('heading',{name:'Selected report',exact:true}).locator('..').getByText(label,{exact:true}).locator('..');
  const checkTotals = async (gross,cost,net) => {
    await selected('Gross Income').getByText(gross,{exact:true}).waitFor();
    await selected('Business Expenses').getByText(cost,{exact:true}).waitFor();
    await selected('Net Income').getByText(net,{exact:true}).waitFor();
  };
  await page.goto(demo);
  await checkTotals('$100.00','$0.00','$100.00');
  const medicaid = page.getByRole('heading',{name:'Medicaid income check',exact:true});
  await medicaid.waitFor();
  for (const tab of ['View History','Profile','Log a record']) {
    await button(tab).click();
    await medicaid.waitFor({state:'detached'});
    assert.equal(await medicaid.count(),0, tab+' must not display the overview Medicaid card');
    await button('Overview').click();
    await medicaid.waitFor();
    assert.equal(await medicaid.count(),1,'Returning from '+tab+' must show exactly one Medicaid card');
  }
  await button('Log a record').click();
  assert.equal(await field('Date').count(),0,'Calendar mode should be the default');
  await button('Date: '+today).click();
  await button('Date: select 2026-12-26').click();
  await button('Date: 2026-12-26').waitFor();
  await button('Date: enter manually').click();
  await field('Date').fill(today);
  await field('Date').press('Enter');
  await button('Date: use calendar').click();
  await button('Date: '+today).waitFor();
  assert.equal(mutations.length,0,'An incomplete record must not submit');
  await field('Income amount ($)').fill('25.50');
  assert.equal(await button('Save income').isDisabled(),true);
  await button('Choose income source ▾').click();
  await button('Add a new source').click();
  await field('New income source').fill('Keyboard payroll');
  await field('New income source').press('Enter');
  await button('Keyboard payroll ▾').waitFor();
  assert.equal(mutations.filter(([p])=>p.endsWith('/records/income')).length,0,'Adding source alone must not save a record');
  await field('Income amount ($)').press('Enter');
  await field('Income amount ($)').press('Enter').catch(()=>{});
  await see('Record saved.');
  assert.equal(mutations.filter(([p])=>p.endsWith('/records/income')).length,1);
  await button('Overview').click();
  await checkTotals('$125.50','$0.00','$125.50');
  await button('Log a record').click();
  await button('Recent income').click();
  await button('Keyboard payroll, Paycheck (W-2), $25.50, 1 entry').waitFor();
  await button('Log a record').click();
  await button('Business expense').click();
  await button('Other business expense').click();
  await field('Expense amount ($)').fill('10');
  assert.equal(await button('Save business expense').isDisabled(),true);
  await button('Choose expense source ▾').click();
  await button('Add a new source').click();
  await field('New expense source').fill('Supplies');
  await field('New expense source').press('Enter');
  await button('Supplies ▾').waitFor();
  assert.equal(expenses.length,0);
  await field('Description (optional)').fill('Keyboard expense');
  await field('Description (optional)').press('Enter');
  await see('Record saved.');
  // Enter may request a duplicate check, but cannot silently confirm it.
  await field('Expense amount ($)').fill('10');
  await button('Choose expense source ▾').click();
  await button('Supplies').click();
  await field('Description (optional)').fill('Separate receipt');
  await field('Description (optional)').press('Enter');
  await page.getByRole('heading',{name:'Possible duplicate expense',exact:true}).waitFor();
  assert.equal(expenses.length,1);
  await button('Review expense').click();
  assert.equal(await field('Expense amount ($)').inputValue(),'10');
  await button('Overview').click();
  await checkTotals('$125.50','$10.00','$115.50');
  await button('View History').click();
  await page.getByRole('button',{name:/December 2026.*Show details/i}).click();
  await see('Gross income: $125.50');
  await see('Business expenses: $10.00');
  await see('Net income: $115.50');
  await page.getByText('Keyboard payroll · $25.50',{exact:true}).locator('..').getByRole('button',{name:'Edit',exact:true}).click();
  await field('Edit amount ($)').fill('30.50');
  await field('Edit amount ($)').press('Enter');
  await see('Record updated.');
  await see('Gross income: $130.50');
  await see('Net income: $120.50');
  await button('Overview').click();
  await checkTotals('$130.50','$10.00','$120.50');
  // Simulate a save from another device, then revisit the overview.
  await button('Profile').click();
  await see('State: Idaho');
  await field('Household size').fill('2');
  await field('Household size').press('Enter');
  await see('Household settings saved.');
  assert.equal(profile.household_size,2);
  income.push({...baseRecord,id:99,note:'Other device',amount:'5.00'});
  await button('Overview').click();
  await checkTotals('$135.50','$10.00','$125.50');
  // Foregrounding an already-open overview also loads the newest totals.
  income.push({...baseRecord,id:100,note:'Second device',amount:'4.00'});
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await checkTotals('$139.50','$10.00','$129.50');
  assert.equal(await medicaid.count(),1,'Refreshing totals must not duplicate the card');
  // A committed write plus failed dashboard reload must never invite a duplicate.
  await button('Log a record').click();
  await button('Income').click();
  await field('Income amount ($)').fill('1');
  await button('Choose income source ▾').click();
  await button('Add a new source').click();
  await field('New income source').fill('Refresh failure');
  await button('Add income source').click();
  await button('Refresh failure ▾').waitFor();
  failNextDashboard=true;
  await field('Income amount ($)').press('Enter');
  await see('Record saved. Use Refresh before submitting again.');
  assert.equal(await field('Income amount ($)').inputValue(),'');
  await button('Overview').click();
  await checkTotals('$140.50','$10.00','$130.50');
  assert.equal(income.filter(row=>row.note==='Refresh failure').length,1);
  assert.deepEqual(unexpected,[]);
  assert.deepEqual(errors,[]);
  await page.close();
}
try {
  await authTest();
  await ledgerTest();
  await businessReviewTest();
  console.log('Keyboard sign-in, reset, verification, signup, record/edit/profile saves, repeat protection and refreshed totals passed.');
} finally { await browser.close(); }
