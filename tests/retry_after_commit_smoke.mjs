// Exercise the actual compiled UI, Flask API and PostgreSQL. Drop the first
// response only AFTER the server commits; the manual retry must not write again.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args:['--no-sandbox']});
const base='http://127.0.0.1:5051';
const fixtureSource='Lost response browser fixture';
try {
  const page=await browser.newPage({viewport:{width:360,height:790}});
  await page.clock.install({time:new Date('2026-01-26T12:00:00Z')});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const button=name=>page.getByRole('button',{name,exact:true});
  const field=name=>page.getByRole('textbox',{name,exact:true});
  const seen=text=>page.getByText(text,{exact:true}).first().waitFor();
  await page.goto(base);
  await seen('LOCAL DEMO');
  await page.getByRole('heading',{name:'Income summary',exact:true}).waitFor();
  await button('Log a record').click();
  await field('Income amount ($)').fill('50');
  await button('Choose income source ▾').click();
  await button('Add a new source').click();
  await field('New income source').fill(fixtureSource);
  await button('Add income source').click();
  await button(fixtureSource+' ▾').waitFor();

  const dashboard=await (await page.request.get(base+'/api/v1/dashboard?start=2026-01-01&end=2026-01-26')).json();
  const household=dashboard.selected.id;
  const endpoint=base+'/api/v1/households/'+household+'/records/income';
  const groups=async()=>{
    const result=await (await page.request.get(base+'/api/v1/households/'+household+'/recent-source-weeks?kind=income&as_of=2026-01-26')).json();
    const group=result.groups.find(group=>group.label===fixtureSource);
    return {count:group?.count??0,total:Number(group?.total??0)};
  };
  assert.deepEqual(await groups(),{count:0,total:0});
  let committedResolve;
  const committed=new Promise(resolve=>{committedResolve=resolve});
  const attempts=[];
  await page.route(endpoint,async route=>{
    if(route.request().method()!=='POST')return route.continue();
    attempts.push({key:route.request().headers()['idempotency-key'], payload:route.request().postDataJSON()});
    if(attempts.length===1){
      const response=await route.fetch();
      assert.equal(response.status(),201);
      await route.abort('failed');
      committedResolve();
    }else await route.continue();
  });
  await button('Save income').click();
  await seen('The write outcome is uncertain. Retry the same record before changing its fields.');
  await committed;
  // The record was persisted even though the UI saw a connection failure.
  assert.deepEqual(await groups(),{count:1,total:50});
  assert.equal(await field('Income amount ($)').inputValue(),'50');
  // Playwright waits until the save lock is released.
  await button('Save income').click();
  await seen('Record saved.');
  assert.equal(attempts.length,2);
  assert.ok(attempts[0].key,'First submission must carry a request identity');
  assert.equal(attempts[0].key,attempts[1].key,'Ambiguous retry must use the same identity');
  assert.deepEqual(attempts[0].payload,attempts[1].payload);
  assert.deepEqual(await groups(),{count:1,total:50});

  await field('Income amount ($)').fill('50');
  await button('Choose income source ▾').click();
  await button(fixtureSource).click();
  await button('Save income').click();
  await seen('Record saved.');
  assert.equal(attempts.length,3);
  assert.notEqual(attempts[1].key,attempts[2].key,'A deliberately new payment must use a new identity');
  assert.deepEqual(await groups(),{count:2,total:100});
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('Retry after commit: lost response reused identity, one payment persisted, deliberate repeat used a fresh identity.');
} finally {
  await browser.close();
}
