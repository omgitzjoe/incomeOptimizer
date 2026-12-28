// Browser coverage of release account controls. This fixture is isolated:
// both Auth and API use local route handlers containing fictional data.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true, args: ['--no-sandbox'] });
const origin = 'http://127.0.0.1:5054';
const authOrigin = 'https://keyboard-fixture.supabase.co';
const requested_at = '2026-12-28T17:00:00.000Z';
const accounts = [
  {email:'alpha@example.test', id:'00000000-0000-4000-8000-000000000101', household:101, name:'Alpha fixture'},
  {email:'beta@example.test', id:'00000000-0000-4000-8000-000000000102', household:102, name:'Beta fixture'},
  {email:'disabled@example.test', id:'00000000-0000-4000-8000-000000000103', household:103, name:'Disabled fixture'},
  {email:'success@example.test', id:'00000000-0000-4000-8000-000000000104', household:104, name:'Success fixture'},
  {email:'release@example.test', id:'00000000-0000-4000-8000-000000000105', household:105, name:'Release fixture', release:true, accepted:false},
];
const accountByEmail = new Map(accounts.map(a => [a.email,a]));
const sessions = new Map();
function session(account) {
  // Syntactically valid JWT, never accepted by any real provider.
  const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const expiry = Math.floor(Date.now()/1000) + 3600;
  const access_token=encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub:account.id,aud:'authenticated',role:'authenticated',exp:expiry})+'.Zml4dHVyZQ';
  sessions.set(access_token,account);
  return {access_token,refresh_token:'fixture-'+account.id,token_type:'bearer',expires_in:3600,
    user:{id:account.id,email:account.email,aud:'authenticated',role:'authenticated',created_at:'2026-12-01T00:00:00Z',app_metadata:{provider:'email',providers:['email']},user_metadata:{}}};
}
for(const a of accounts) { a.status='none'; a.enabled=a.household!==103; }
function deletion(a) { return {enabled:a.enabled,status:a.status,requested_at:a.status==='pending'?requested_at:null}; }
const totals = { gross:'0.00', business_expenses:'0.00', net:'0.00' };
const dashboard = a => ({
  households:[{id:a.household,name:a.name}],selected:{id:a.household,name:a.name},
  self_person_id:a.household,rows:[{person_id:a.household,person_name:a.name,
    paycheck_income:'0.00',gig_income:'0.00',other_income:'0.00',...totals,vehicle_expenses:'0.00',
    total_miles:null,work_miles:null,business_use_pct:null,self_employment_net:'0.00'}],
  income:[],expenses:[],mileage:[],monthly:[],history_months:[],...totals,
});
let holdLogout, logoutStarted=false, loseDeletionResponse=false, loseReconciliation=false, holdOldDashboard, oldDashboardStarted=false;
const calls=[], unexpected=[];
const page=await browser.newPage({viewport:{width:360,height:820}});
const button=n=>page.getByRole('button',{name:n,exact:true});
const field=n=>page.getByLabel(n,{exact:true});
const see=n=>page.getByText(n,{exact:true}).first().waitFor();
async function signIn(a) {
  // No artificial delay after the new form appears. A fast account switch
  // used to ignore the next submission while the old logout was settling.
  await field('Email address').fill(a.email);
  await field('Password').fill('fixture-password');
  await field('Password').press('Enter');
}
async function profile(a) {
  await button('Profile').click();
  await see(a.name+' (you)');
  for(const other of accounts.filter(x=>x!==a)) assert.equal(await page.getByText(other.name+' (you)',{exact:true}).count(),0);
}
async function signOutWithDelay() {
  logoutStarted=false;
  let resolve;
  holdLogout=new Promise(r=>{resolve=r;});
  await button('Sign out').click();
  await see('Signing out');
  await page.waitForFunction(()=>document.body?.innerText.includes('Please wait before signing in again.'));
  assert.equal(await field('Email address').count(),0,'Do not mount the email field while logout is in flight');
  assert.equal(await field('Password').count(),0,'No password input before logout settles');
  assert.equal(await button('Profile').count(),0,'Old ledger must disappear immediately');
  for(let i=0;i<30&&!logoutStarted;i++) await new Promise(r=>setTimeout(r,50));
  assert.equal(logoutStarted,true);
  resolve();holdLogout=undefined;
  await field('Email address').waitFor();
}
try {
  await page.route('**/*',async route=>{
    const rq=route.request(), url=new URL(rq.url());
    if(url.origin===authOrigin){
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET,POST,PUT,OPTIONS',
        'access-control-allow-headers':'*','access-control-max-age':'0'};
      if(rq.method()==='OPTIONS')return route.fulfill({status:204,headers});
      if(url.pathname==='/auth/v1/token'&&url.searchParams.get('grant_type')==='password'){
        const a=accountByEmail.get(rq.postDataJSON()?.email);
        assert.ok(a,'Only fictional accounts may sign in');
        calls.push(['login',a.id]);
        return route.fulfill({status:200,headers,json:session(a)});
      }
      if(url.pathname==='/auth/v1/logout'){
        logoutStarted=true;
        if(holdLogout) await holdLogout;
        return route.fulfill({status:204,headers});
      }
      unexpected.push(url.pathname);return route.fulfill({status:404,headers,json:{}});
    }
    if(url.origin!==origin){unexpected.push(url.origin);return route.abort();}
    if(!url.pathname.startsWith('/api/v1/'))return route.continue();
    const token=(rq.headers().authorization??'').replace(/^Bearer /,'');
    const a=sessions.get(token);
    assert.ok(a,'A cloud API call must carry a fixture account token');
    const path=url.pathname.slice('/api/v1'.length);
    const method=rq.method();
    calls.push([method,path,a.id]);
    if(path==='/account/deletion'){
      if(method==='POST'){
        assert.equal(a.enabled,true);
        assert.deepEqual(rq.postDataJSON(),{confirmation:'DELETE MY ACCOUNT'});
        a.status='pending';
        if(loseDeletionResponse){loseDeletionResponse=false;loseReconciliation=true;return route.abort();}
        return route.fulfill({status:202,json:deletion(a)});
      }
      if(loseReconciliation){loseReconciliation=false;return route.abort();}
      return route.fulfill({json:deletion(a)});
    }
    if(a.status!=='none')return route.fulfill({status:423,json:{code:'ACCOUNT_DELETION_PENDING',error:'Account deletion has been requested. Access is locked while it is processed.'}});
    if(path==='/preview-notice'){
      if(!a.release)return route.fulfill({json:{enabled:false,accepted:false}});
      const version='release-v1:'+'a'.repeat(64);
      if(method==='POST'){assert.deepEqual(rq.postDataJSON(),{version});a.accepted=true;}
      return route.fulfill({json:{enabled:true,accepted:a.accepted,version}});
    }
    if(path==='/account'){
      assert.ok(!a.release||a.accepted,'Release ledger must not initialize before current policy acceptance');
      return route.fulfill({json:{ready:true}});
    }
    if(path==='/dashboard'){
      if(a===accounts[0]&&holdOldDashboard&&!oldDashboardStarted){
        oldDashboardStarted=true;
        await holdOldDashboard;
        return route.fulfill({status:423,json:{code:'ACCOUNT_DELETION_PENDING',error:'Fixture stale response'}});
      }
      return route.fulfill({json:dashboard(a)});
    }
    if(path==='/benefits/household')return route.fulfill({json:{enabled:true,state:'ID',household_size:1,verified_states:['ID']}});
    if(path===`/households/${a.household}/benefits/summary`)return route.fulfill({json:{configured:false,periods:[]}});
    if(path===`/households/${a.household}/reminders`)return route.fulfill({json:{enabled:true,reminders:[]}});
    if(path===`/households/${a.household}/income-sources`||path===`/households/${a.household}/expense-tags`)return route.fulfill({json:{sources:[]}});
    unexpected.push(path);return route.fulfill({status:404,json:{}});
  });
  await page.goto(origin);
  await field('Email address').waitFor();
  assert.equal(await page.getByRole('link',{name:'Privacy policy'}).count(),1);
  assert.equal(await page.getByRole('link',{name:'Account deletion information'}).count(),1);
  await signIn(accounts[0]);await profile(accounts[0]);
  let releaseOldDashboard;
  holdOldDashboard=new Promise(r=>{releaseOldDashboard=r;});
  await button('Overview').click();
  for(let i=0;i<30&&!oldDashboardStarted;i++) await new Promise(r=>setTimeout(r,50));
  assert.equal(oldDashboardStarted,true,'Hold an API response from the account being signed out');
  await signOutWithDelay();
  await signIn(accounts[1]);await profile(accounts[1]);
  const staleResponse=page.waitForResponse(r=>r.url().startsWith(origin+'/api/v1/dashboard?')&&r.status()===423);
  releaseOldDashboard();holdOldDashboard=undefined;
  // A delayed lock response for Alpha must not lock Beta.
  await staleResponse;
  await page.waitForTimeout(100);
  await see(accounts[1].name+' (you)');
  assert.equal(await page.getByText('Account deletion pending',{exact:true}).count(),0);
  await button('Request account deletion').click();
  assert.equal(await button('Submit deletion request').isEnabled(),false);
  await field('Deletion confirmation').fill('DELETE MY ACCOUN');
  assert.equal(await button('Submit deletion request').isEnabled(),false);
  await button('Cancel').click();
  assert.equal(calls.filter(c=>c[0]==='POST'&&c[1]==='/account/deletion').length,0);
  await button('Request account deletion').click();
  await field('Deletion confirmation').fill('DELETE MY ACCOUNT');
  loseDeletionResponse=true;
  await button('Submit deletion request').click();
  await see('Could not confirm your deletion request. Check account status before continuing.');
  assert.equal(await button('Profile').count(),0,'Uncertain deletion must close the ledger until checked');
  assert.equal(calls.filter(c=>c[0]==='POST'&&c[1]==='/account/deletion').length,1);
  await button('Check account status').click();
  await see('Account deletion pending');
  assert.equal(await button('Profile').count(),0);
  assert.equal(await page.getByText('Beta fixture (you)',{exact:true}).count(),0);
  assert.equal(await page.getByText('Account deletion completed',{exact:true}).count(),0);
  await signOutWithDelay();
  const previousCalls=calls.length;
  await signIn(accounts[1]);
  await see('Account deletion pending');
  assert.ok(!calls.slice(previousCalls).some(c=>c[1]==='/account'||c[1]==='/dashboard'||c[1]==='/preview-notice'),
    'Do not initialize or open a pending account ledger');
  await signOutWithDelay();
  await signIn(accounts[0]);await profile(accounts[0]);
  // Simulate deletion on another device. The very next API request returns
  // a lock, immediately unmounting this device's ledger.
  accounts[0].status='pending';
  await button('Overview').click();
  await see('Account deletion pending');
  assert.equal(await button('Profile').count(),0);
  accounts[0].status='completed';
  await button('Check request status').click();
  await see('Account deletion completed');
  await signOutWithDelay();
  await signIn(accounts[2]);await profile(accounts[2]);
  assert.equal(await button('Request account deletion').count(),0,'Feature is disabled until provisioning/operator workflow verified');
  assert.equal(await page.getByRole('link',{name:'Privacy policy'}).count(),1);
  assert.equal(await page.getByRole('link',{name:'Account deletion information'}).count(),1);
  await signOutWithDelay();
  await signIn(accounts[3]);await profile(accounts[3]);
  await button('Request account deletion').click();
  await field('Deletion confirmation').fill('DELETE MY ACCOUNT');
  await button('Submit deletion request').click();
  await see('Account deletion pending');
  assert.equal(calls.filter(c=>c[0]==='POST'&&c[1]==='/account/deletion'&&c[2]===accounts[3].id).length,1);
  assert.equal(await button('Profile').count(),0);
  await signOutWithDelay();
  const consentStart=calls.length;
  await signIn(accounts[4]);
  await see('Before using Income Optimizer');
  assert.equal(await page.getByRole('link',{name:'Terms of use'}).count(),1);
  assert.equal(await page.getByRole('link',{name:'Privacy policy'}).count(),1);
  assert.ok(!calls.slice(consentStart).some(c=>c[1]==='/account'||c[1]==='/dashboard'));
  await button('I understand and accept').click();
  await profile(accounts[4]);
  assert.equal(accounts[4].accepted,true);
  assert.deepEqual(unexpected,[]);
  console.log('Account privacy browser suite passed: delayed logout, account switching, explicit deletion, pending/remote lock, completion, feature gate and release consent.');
} finally { await browser.close(); }
