import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { challengeUrl, challengeNavigation, challengeMessage } from '../frontend/src/nativeChallengeProtocol.ts';

const page = 'https://income-optimizer-app.vercel.app/native-security-check';
test('only the stable hosted security page and actual provider origin may load', () => {
  assert.equal(challengeUrl('https://income-optimizer-app.vercel.app'), page);
  for (const bad of ['', 'http://income-optimizer-app.vercel.app', 'https://income-optimizer-app.vercel.app.evil.test', 'https://income-optimizer-app.vercel.app/'])
    assert.equal(challengeUrl(bad), undefined);
  for (const good of [page, 'https://challenges.cloudflare.com/turnstile/fixture']) assert.ok(challengeNavigation(good, page));
  for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'https://user@challenges.cloudflare.com/', 'https://challenges.cloudflare.com.evil.test/', 'https://income-optimizer-app.vercel.app/', page+'?x=1', 'http://challenges.cloudflare.com/'])
    assert.equal(challengeNavigation(bad, page), false);
});

test('bridge accepts bounded opaque tokens only from the exact hosted page', () => {
  assert.deepEqual(challengeMessage(page,page,JSON.stringify({kind:'token',token:'0.valid-fixture'}),page),{kind:'token',token:'0.valid-fixture'});
  assert.deepEqual(challengeMessage(page,page,'{"kind":"reset"}',page),{kind:'reset'});
  assert.deepEqual(challengeMessage(new URL(page).origin,page,'{"kind":"token","token":"origin-value"}',page),{kind:'token',token:'origin-value'});
  assert.equal(challengeMessage(new URL(page).origin,page,'{"kind":"token","token":"bad"}',new URL(page).origin),undefined);
  for (const bad of ['invalid JSON','null','[]','{"kind":"token"}','{"kind":"token","token":1}','{"kind":"token","token":"abc def"}',JSON.stringify({kind:'token',token:'a'.repeat(2049)})])
    assert.equal(challengeMessage(page,page,bad,page),undefined);
  for (const bad of ['https://challenges.cloudflare.com/', page+'?x=1', 'https://evil.test'])
    assert.equal(challengeMessage(bad,page,'{"kind":"token","token":"fake"}',page),undefined);
});

test('hosted page passes actual provider callbacks and fails closed on expiry or load failure', () => {
  let options, script;
  const messages = [];
  const element = {dataset:{siteKey:'fixture_public_key'}};
  const status = {};
  const sandbox = {
    document:{
      getElementById: id => id === 'challenge' ? element : status,
      createElement: () => (script = {}),
      head:{appendChild() {}},
    },
    window:{
      ReactNativeWebView:{postMessage: s => messages.push(JSON.parse(s))},
      turnstile:{render: (_element, config) => {options=config;}},
    },
  };
  vm.runInNewContext(readFileSync(new URL('../static/native-security-check.js',import.meta.url),'utf8'),sandbox);
  assert.equal(script.src,'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
  script.onload();
  assert.equal(options.sitekey,'fixture_public_key');
  options.callback('fixture-token'); options['expired-callback'](); options['error-callback'](); script.onerror();
  assert.deepEqual(messages,[{kind:'token',token:'fixture-token'},{kind:'reset'},{kind:'reset'},{kind:'reset'}]);
});
