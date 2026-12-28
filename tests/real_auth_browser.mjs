import assert from 'node:assert/strict';
import http from 'node:http';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {chromium}=require('playwright');
const app='https://ledger.test', auth='https://fixture.supabase.co';
const password=process.env.BETA_TEST_PASSWORD;
const authPort=Number(process.env.TEST_AUTH_PORT), appPort=Number(process.env.TEST_APP_PORT);
assert.ok(Number.isInteger(authPort)&&authPort>0&&authPort<65536);
assert.ok(Number.isInteger(appPort)&&appPort>0&&appPort<65536);
assert.ok(process.env.CHROME_BIN);
assert.ok(password);
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args:['--no-sandbox']});
function callLocal(port,path,method,headers,body){
  return new Promise((resolve,reject)=>{
    const h={...headers};delete h['content-length'];delete h['connection'];delete h['accept-encoding'];delete h['host'];
    if(port===appPort)h.host='ledger.test';
    const request=http.request({hostname:'127.0.0.1',port,path,method,headers:h},r=>{
      const chunks=[];r.on('data',x=>chunks.push(x));r.on('end',()=>resolve({status:r.statusCode,headers:r.headers,body:Buffer.concat(chunks)}));
    });request.on('error',reject);request.end(body||undefined);
  });
}
async function pageFor(){
  const context=await browser.newContext({viewport:{width:360,height:800},timezoneId:"UTC",serviceWorkers:"block"});
  const page=await context.newPage();page.setDefaultTimeout(20000);
  await page.route('**/*',async route=>{
    const rq=route.request(),url=new URL(rq.url());
    const isAuth=url.origin===auth;
    if(url.origin!==app&&!isAuth)return route.abort();
    if(isAuth&&rq.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':app,'access-control-allow-methods':'GET,POST,PUT,OPTIONS','access-control-allow-headers':'*'}});
    let path=url.pathname+url.search;
    if(isAuth){assert.ok(path.startsWith('/auth/v1/'));path=path.slice('/auth/v1'.length);}
    const r=await callLocal(isAuth?authPort:appPort,path,rq.method(),rq.headers(),rq.postDataBuffer());
    const headers={...r.headers};for(const key of ['transfer-encoding','connection','content-length'])delete headers[key];
    if(isAuth){headers['access-control-allow-origin']=app;headers['access-control-allow-headers']='*';}
    return route.fulfill({status:r.status,headers,body:r.body});
  });
  await page.goto(app);
  return {page,context};
}
async function login(page,address,name,amount,forbidden,switching=false){
  await page.getByLabel('Working',{exact:true}).waitFor({state:'hidden'});
  await page.getByLabel('Email address',{exact:true}).fill(address);
  await page.getByLabel('Password',{exact:true}).fill(password);
  const dashboard=page.waitForResponse(r=>r.url().startsWith(app+'/api/v1/dashboard?')&&r.status()===200);
  if(switching) {
  const button=page.getByRole('button',{name:'Sign in',exact:true});

  await button.click({timeout:8000});
  }
  else await page.getByLabel('Password',{exact:true}).press('Enter');
  let data;try{data=await (await dashboard).json()}catch(e){throw e}
  assert.equal(data.gross,amount);
  assert.equal(data.rows[0].person_name,name);
  await page.getByRole('button',{name:'Profile',exact:true}).click();
  await page.getByText(name+' (you)',{exact:true}).waitFor();
  assert.equal(await page.getByText(forbidden+' (you)',{exact:true}).count(),0);
}
try{
 const a=await pageFor(),b=await pageFor();
 await login(a.page,'alice@example.test','Alpha account','111.11','Beta account');
 await login(b.page,'bob@example.test','Beta account','222.22','Alpha account');
 console.log('PASS Two independent browser sessions show only their own ledger and profile (real local auth/API)');
 await a.page.getByRole('button',{name:'Sign out',exact:true}).click();
 await a.page.getByLabel('Email address',{exact:true}).waitFor();
 assert.equal(await a.page.getByText('Alpha account (you)',{exact:true}).count(),0);
 await login(a.page,'bob@example.test','Beta account','222.22','Alpha account',true);
 console.log('PASS Same-tab sign-out and account switch clears previous account identity and loads only new ledger');
 await a.page.getByRole('button',{name:'Sign out',exact:true}).click();
 await a.page.getByLabel('Email address',{exact:true}).waitFor();
 await b.page.getByRole('button',{name:'Overview',exact:true}).click();
 await b.page.getByRole('button',{name:'Profile',exact:true}).click();
 await b.page.getByText('Beta account (you)',{exact:true}).waitFor();
 console.log('PASS Signing out one browser session does not sign out the separate browser session');
 await a.context.close();await b.context.close();
}finally{await browser.close()}
