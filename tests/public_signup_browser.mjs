import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve, extname } from 'node:path';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const owner = process.env.TEST_OWNER_CHALLENGE === '1';
const root = fileURLToPath(new URL(owner ? '../frontend/dist-owner-auth-test/' : '../frontend/dist-public-auth-test/', import.meta.url));
const app = 'https://ledger.test';
const auth = 'https://public-fixture.supabase.co';
const browser = await chromium.launch({headless: true, args: ['--no-sandbox'], ...(process.env.CHROME_BIN ? {executablePath: process.env.CHROME_BIN} : {})});
const context = await browser.newContext({viewport:{width:360,height:800},serviceWorkers:'block'});
const page = await context.newPage();
const sent = [];
const mime={'.js':'application/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.png':'image/png','.ttf':'font/ttf'};
try {
  await page.route('**/*', async route => {
    const rq=route.request(),url=new URL(rq.url());
    if(url.origin===app){
      const path=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
      if(!path.startsWith(root)) return route.abort();
      try {return route.fulfill({body:await readFile(path),contentType:mime[extname(path)]||'application/octet-stream'});}
      catch {return route.fulfill({status:404,body:'Not found'});}
    }
    if(url.origin==='https://challenges.cloudflare.com'){
      // A fictional provider script only. Never solve or request a real challenge.
      return route.fulfill({contentType:'application/javascript',body:`
        let seq=0, elements=new Map();
        window.turnstile={render(target, opts){
          const id=String(++seq), button=document.createElement('button');
          button.type='button';button.textContent='Complete fixture challenge';
          button.onclick=()=>opts.callback('fixture-token-'+id);
          target.append(button);elements.set(id,button);return id;
        },remove(id){elements.get(id)?.remove();elements.delete(id)}};
      `});
    }
    if(url.origin===auth){
      const headers={'access-control-allow-origin':app,'access-control-allow-methods':'GET,POST,PUT,OPTIONS','access-control-allow-headers':'*'};
      if(rq.method()==='OPTIONS')return route.fulfill({status:204,headers});
      if(rq.method()==='POST'){
        sent.push({path:url.pathname,body:rq.postDataJSON()});
        return route.fulfill({status:429,headers,contentType:'application/json',body:JSON.stringify({code:'over_email_send_rate_limit',message:'Fixture rate limit'})});
      }
    }
    return route.abort();
  });
  await page.goto(app);

  if (owner) {
    assert.equal(await page.getByRole('button',{name:'Create an account',exact:true}).count(),0);
    await page.getByLabel('Email address',{exact:true}).fill('owner@example.test');
    await page.getByLabel('Password',{exact:true}).fill('fictional-password-123');
    const login=page.getByRole('button',{name:'Sign in',exact:true});
    await page.getByRole('button',{name:'Complete fixture challenge'}).waitFor();
    assert.equal(await login.isEnabled(),false);
    await page.getByRole('button',{name:'Complete fixture challenge'}).click();
    await login.click();
    await page.getByText('Too many sign-in requests. Wait a little and try again.').waitFor();
    assert.equal(sent.length,1);
    assert.equal(sent[0].path,'/auth/v1/token');
    assert.match(sent[0].body.gotrue_meta_security.captcha_token,/^fixture-token-/);
    await page.getByRole('button',{name:'Forgot password?',exact:true}).click();
    await page.getByRole('button',{name:'Complete fixture challenge'}).click();
    await page.getByRole('button',{name:'Send reset code',exact:true}).click();
    await page.getByText('The email service is temporarily at its limit. Try again later.').waitFor();
    assert.equal(sent[1].path,'/auth/v1/recover');
    assert.notEqual(sent[1].body.gotrue_meta_security.captcha_token,sent[0].body.gotrue_meta_security.captcha_token);
    console.log('PASS protected owner build keeps signup disabled and supports fresh challenge for existing-account login and recovery');
  } else {
  await page.getByRole('button',{name:'Create an account',exact:true}).click();
  await page.getByLabel('Email address',{exact:true}).fill('new@example.test');
  await page.getByLabel('New password',{exact:true}).fill('fictional-password-123');
  await page.getByLabel('Confirm new password',{exact:true}).fill('fictional-password-123');
  const signup=page.getByRole('button',{name:'Create account',exact:true});
  await page.getByRole('button',{name:'Complete fixture challenge'}).waitFor();
  assert.equal(await signup.isEnabled(),false);
  await page.getByRole('button',{name:'Complete fixture challenge'}).click();
  await signup.click();
  await page.getByText('The email service is temporarily at its limit. Try again later.').waitFor();
  assert.equal(sent.length,1);
  assert.equal(sent[0].path,'/auth/v1/signup');
  assert.match(sent[0].body.gotrue_meta_security.captcha_token,/^fixture-token-/);
  assert.equal(await signup.isEnabled(),false);
  await page.getByRole('button',{name:'Complete fixture challenge'}).click();
  await signup.click();
  await page.getByText('The email service is temporarily at its limit. Try again later.').waitFor();
  assert.equal(sent.length,2);
  assert.notEqual(sent[1].body.gotrue_meta_security.captcha_token,sent[0].body.gotrue_meta_security.captcha_token);
  await page.getByRole('button',{name:'Back to sign in',exact:true}).click();
  await page.getByRole('button',{name:'Forgot password?',exact:true}).click();
  await page.getByRole('button',{name:'Complete fixture challenge'}).click();
  await page.getByRole('button',{name:'Send reset code',exact:true}).click();
  await page.getByText('The email service is temporarily at its limit. Try again later.').waitFor();
  assert.equal(sent[2].path,'/auth/v1/recover');
  assert.notEqual(sent[2].body.gotrue_meta_security.captcha_token,sent[1].body.gotrue_meta_security.captcha_token);
  console.log('PASS public signup and recovery require a fresh challenge and clearly report provider rate limits');
  }
} finally { await browser.close(); }
