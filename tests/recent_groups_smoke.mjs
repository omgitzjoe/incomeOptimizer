// Compile frontend/dist and serve via a local static server on port 5052.
// Synthetic dashboard and request fixtures; never accesses a live ledger.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.IO_TEST_ORIGIN || 'http://127.0.0.1:5052';
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true, args: ['--no-sandbox'] });
const incomeRecord = (id, note, day, amount) => ({ id, note, entry_date: '2026-12-' + day, amount, kind: 'gig', person: 'Fixture' });
const expenseRecord = (id, tag, note, day) => ({ id, tag, note, entry_date: '2026-12-' + day, amount: '10.00', kind: 'vehicle', person: 'Fixture' });
try {
  for (const width of [320, 1280]) {
    let income = [incomeRecord(4, 'DoorDash', '24', '20.00'), incomeRecord(3, 'Spark', '23', '15.00'), incomeRecord(2, 'doordash', '15', '10.00')];
    const expenses = [expenseRecord(44, 'Gas', 'Receipt one', '24'), expenseRecord(43, 'Gas', 'Receipt two', '23'), expenseRecord(42, 'gas', 'Receipt three', '22'), expenseRecord(41, 'Gas', 'Receipt four', '21'), expenseRecord(33, 'Car insurance', 'December', '23')];
    const mileage = [{person_id: 1, person:'Fixture', week_ending:'2026-12-20', work_miles:'5', total_miles:'10', business_use_pct:'50.00'}];
    const removed = [], edited = [], errors = [], unexpected = [];
    const page = await browser.newPage({ viewport:{width,height:840} });
    await page.clock.install({time:new Date('2026-12-27T12:00:00Z')});
    page.on('pageerror', error => errors.push(error.message));
    const money = () => {
      const gross=income.reduce((sum,row)=>sum+Number(row.amount),0);
      const cost=expenses.reduce((sum,row)=>sum+Number(row.amount),0);
      return {gross:gross.toFixed(2), business_expenses:cost.toFixed(2), net:(gross-cost).toFixed(2)};
    };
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
      const editKind = path.match(/^\/households\/1\/records\/(income|expense|mileage)\/update$/)?.[1];
      if (request.method() === 'POST' && editKind) {
        const fields=request.postDataJSON();
        edited.push([editKind,fields]);
        if(editKind==='mileage'){
          const index=mileage.findIndex(row=>String(row.person_id)===fields.person&&row.week_ending===fields.original_date);
          assert.notEqual(index,-1);
          mileage[index]={...mileage[index], week_ending:fields.date, work_miles:fields.work_miles, total_miles:fields.total_miles,
            business_use_pct:(Number(fields.work_miles)/Number(fields.total_miles)*100).toFixed(2)};
        }else{
          const rows=editKind==='income'?income:expenses;
          const index=rows.findIndex(row=>String(row.id)===fields.entry);
          assert.notEqual(index,-1);
          if(editKind==='income' && !['DoorDash','Spark'].includes(fields.note)) {
            return route.fulfill({status:400,json:{error:'Choose a saved source.'}});
          }
          if(editKind==='expense'&&rows.some(row=>row.id!==Number(fields.entry)&&row.entry_date===fields.date&&row.kind===fields.category
            &&row.tag.toLowerCase()===fields.tag.toLowerCase()&&Number(row.amount)===Number(fields.amount))&&fields.confirm_duplicate!=='yes'){
            return route.fulfill({status:409,json:{code:'POSSIBLE_DUPLICATE_EXPENSE',error:'Another gas receipt matches.'}});
          }
          rows[index]={...rows[index],entry_date:fields.date,kind:fields.category,amount:Number(fields.amount).toFixed(2),note:fields.note,
            ...(editKind==='expense'?{tag:fields.tag}:{})};
        }
        return route.fulfill({json:{updated:true}});
      }
      if (request.method() === 'GET') {
        if (path === '/dashboard') return route.fulfill({ json:{
          ...money(), households:[{id:1,name:'Synthetic'}], selected:{id:1,name:'Synthetic'},
          rows:[{...money(), person_id:1, person_name:'Fixture', paycheck_income:'0.00', gig_income:money().gross, other_income:'0.00'}],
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
        if (path === '/households/1/income-sources') return route.fulfill({json:{sources:['DoorDash','Spark']}});
        if (path === '/households/1/expense-tags') return route.fulfill({json:{sources:['Gas','Car insurance']}});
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
    await button('Log a record').click();
    await heading('Recent records').waitFor();
    assert.equal(await button('Recent records').count(),0);
    assert.equal(await button('Documents').count(),0);
    assert.equal(await heading('Log a record').count(),1);
    assert.ok(await heading('Log a record').evaluate((el)=>el.compareDocumentPosition(
      [...document.querySelectorAll('[role=heading],h1,h2,h3')].find(h=>h.textContent==='Recent records')) & Node.DOCUMENT_POSITION_FOLLOWING));
    const logAmount=page.getByRole('textbox',{name:'Income amount ($)',exact:true});
    await logAmount.fill('31.25');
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
    // Edit an actual older income entry. Moving its date and saved source
    // must update both groups, and keep the original ID instead of inserting.
    await button('Edit').click();
    await button('Edit date: 2026-12-15').click();
    await button('Edit date: select 2026-12-24').click();
    await button('DoorDash ▾').click();
    await button('Spark').click();
    await page.getByRole('textbox',{name:'Edit amount ($)',exact:true}).fill('12.50');
    await button('Save changes').click();
    const remainingDoor=button('DoorDash, Self-employment, $20.00, 1 entry');
    await remainingDoor.waitFor();
    assert.equal(await remainingDoor.getAttribute('aria-expanded'),'true');
    await button('Spark, Self-employment, $27.50, 2 entries').waitFor();
    assert.deepEqual(edited[0],['income',{entry:'2',date:'2026-12-24',category:'gig',amount:'12.50',note:'Spark'}]);
    assert.equal(income.length,3);
    const selectedSpark=button('Spark, Self-employment, $27.50, 2 entries');
    await selectedSpark.click();
    // The selected source was second, but now precedes every other source.
    await page.waitForFunction(()=>{
      const headers=[...document.querySelectorAll('[role=button][aria-label]')].filter(el=>el.getAttribute('aria-label')?.includes('Self-employment, $'));
      return headers[0]?.getAttribute('aria-label').startsWith('Spark,');
    });
    await page.waitForFunction(()=>{
      const selected=document.querySelector('[aria-label="Spark, Self-employment, $27.50, 2 entries"]');
      const rect=selected?.getBoundingClientRect();
      return rect && rect.top>=0 && rect.bottom<=innerHeight;
    });
    assert.equal(await logAmount.inputValue(),'31.25','Inspecting activity must not reset the in-progress log form');
    await page.getByRole('button',{name:/Dec 21, 2026.*27.50, 2 entries/}).click();
    const corrected=page.getByText('Spark · $12.50',{exact:true});
    await corrected.waitFor();
    await corrected.locator('../..').getByRole('button',{name:'Remove',exact:true}).click();
    await button('Confirm removal').click();
    await page.getByText('Record removed.',{exact:true}).first().waitFor();
    await button('Spark, Self-employment, $15.00, 1 entry').waitFor();
    assert.deepEqual(removed,[{entry:'2', confirm:'yes'}]);
    await button('Recent expenses').click();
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
    // An expense from the second page remains editable, with the same
    // explicit review/confirmation required when its new date duplicates.
    const fourth=page.getByText('Gas · Receipt four · $10.00',{exact:true});
    await fourth.locator('../..').getByRole('button',{name:'Edit',exact:true}).click();
    await button('Edit date: 2026-12-21').click();
    await button('Edit date: select 2026-12-23').click();
    await page.getByRole('textbox',{name:'Edit description',exact:true}).fill('Corrected receipt four');
    // A refresh of an unchanged row keeps this draft and re-reads the
    // loaded page range without copying a previously appended page.
    const refreshedSecondPage=page.waitForResponse(response=>{
      const url=new URL(response.url());
      return url.pathname.endsWith('/recent-source-weeks')&&url.searchParams.get('week')==='2026-12-21'
        &&url.searchParams.get('offset')==='2'&&response.ok();
    });
    await button('Refresh').click();
    await refreshedSecondPage;
    assert.equal(await page.getByRole('textbox',{name:'Edit description',exact:true}).inputValue(),'Corrected receipt four');
    assert.equal(await page.getByText('Gas · Receipt four · $10.00',{exact:true}).count(),1);
    await button('Save changes').click();
    await heading('Possible duplicate expense').waitFor();
    await button('Review expense').click();
    assert.equal(await page.getByRole('textbox',{name:'Edit description',exact:true}).inputValue(),'Corrected receipt four');
    assert.equal(expenses.find(row=>row.id===41).entry_date,'2026-12-21');
    await button('Save changes').click();
    await heading('Possible duplicate expense').waitFor();
    await button('Save anyway').click();
    await page.getByText('Gas · Corrected receipt four · $10.00',{exact:true}).waitFor();
    assert.equal(await page.getByText('Gas · Corrected receipt four · $10.00',{exact:true}).count(),1);
    assert.deepEqual(edited.slice(1,4),[
      ['expense',{entry:'41',date:'2026-12-23',category:'vehicle',amount:'10.00',note:'Corrected receipt four',tag:'Gas'}],
      ['expense',{entry:'41',date:'2026-12-23',category:'vehicle',amount:'10.00',note:'Corrected receipt four',tag:'Gas'}],
      ['expense',{entry:'41',date:'2026-12-23',category:'vehicle',amount:'10.00',note:'Corrected receipt four',tag:'Gas',confirm_duplicate:'yes'}],
    ]);
    assert.equal(expenses.length,5);
    await button('Recent mileage').click();
    await heading('Fixture').waitFor();
    await page.getByText('Fixture · Week ending 2026-12-20',{exact:true}).waitFor();
    await button('Edit').click();
    await button('Edit week ending: 2026-12-20').click();
    await button('Edit week ending: select 2026-12-27').click();
    await page.getByRole('textbox',{name:'Edit work miles',exact:true}).fill('6');
    await page.getByRole('textbox',{name:'Edit total miles',exact:true}).fill('12');
    await button('Save changes').click();
    await page.getByText('Fixture · Week ending 2026-12-27',{exact:true}).waitFor();
    assert.deepEqual(edited[4],['mileage',{person:'1',original_date:'2026-12-20',date:'2026-12-27',work_miles:'6',total_miles:'12'}]);
    assert.equal(mileage.length,1);
    assert.equal(await logAmount.inputValue(),'31.25','Browsing other record kinds must not reset the log form');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    await button('Profile').click();
    await heading('Forms and documents').waitFor();
    assert.ok(await heading('Household members').evaluate(el=>el.compareDocumentPosition(
      [...document.querySelectorAll('[role=heading],h1,h2,h3')].find(h=>h.textContent==='Forms and documents')) & Node.DOCUMENT_POSITION_FOLLOWING));
    await button('Log a record').click();
    assert.equal(await heading('Forms and documents').count(),0);
    assert.equal(await logAmount.inputValue(),'31.25');
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('Recent groups: collapsed source totals, week totals and empty weeks, paged details, exact removal, calendar/source/amount edits, duplicate expense confirmation, mileage edits, and responsive layouts passed.');
} finally {
  await browser.close();
}
