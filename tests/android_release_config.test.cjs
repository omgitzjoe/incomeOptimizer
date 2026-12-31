const { test } = require('node:test');
const assert = require('node:assert/strict');
const readConfig = require('../frontend/app.config.js');
const base = require('../frontend/app.json').expo;
const keys = ['INCOME_ANDROID_VARIANT','EXPO_PUBLIC_API_URL','INCOME_ANDROID_RELEASE_HOST','EXPO_PUBLIC_SUPABASE_URL','EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY','EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH','EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY','EXPO_PUBLIC_TURNSTILE_SITE_KEY'];
function withEnv(values, fn) {
  const prior = Object.fromEntries(keys.map(k => [k,process.env[k]]));
  try {
    for (const key of keys) delete process.env[key];
    Object.assign(process.env, values);
    fn();
  } finally {
    for (const key of keys) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  }
}
const release = {
  INCOME_ANDROID_VARIANT: 'store',
  EXPO_PUBLIC_API_URL: 'https://income-optimizer-app.vercel.app',
  INCOME_ANDROID_RELEASE_HOST: 'income-optimizer-app.vercel.app',
  EXPO_PUBLIC_SUPABASE_URL: 'https://fixture.supabase.co',
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH: '8',
  EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY: '0',
  EXPO_PUBLIC_TURNSTILE_SITE_KEY: 'fixture_public_key',
};
test('development and current web config remain unchanged', () => withEnv({}, () => {
  assert.deepEqual(readConfig({config:base}),base);
}));
test('fixture is not a production store package', () => withEnv({
  INCOME_ANDROID_VARIANT:'fixture', EXPO_PUBLIC_API_URL:'https://example.invalid',
}, () => {
  const result=readConfig({config:base});
  assert.equal(result.android.package,'com.incomeoptimizer.buildqa');
  assert.equal(result.android.allowBackup,false);
}));
test('fixture rejects auth/environment leakage', () => withEnv({
  INCOME_ANDROID_VARIANT:'fixture', EXPO_PUBLIC_API_URL:'https://example.invalid',
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
}, () => assert.throws(() => readConfig({config:base}))));
test('store build refuses missing or unsafe environment', () => {
  for (const patch of [
    {EXPO_PUBLIC_API_URL:'http://example.com'}, {EXPO_PUBLIC_API_URL:'https://example.com/path'},
    {EXPO_PUBLIC_API_URL:'https://wrong.example.com'}, {EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_secret_fixture'},
    {EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH:'6'}, {EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY:'1'}, {EXPO_PUBLIC_TURNSTILE_SITE_KEY:''}, {EXPO_PUBLIC_TURNSTILE_SITE_KEY:'bad'},
    {EXPO_PUBLIC_API_URL:'https://example.invalid',INCOME_ANDROID_RELEASE_HOST:'example.invalid'},
    {EXPO_PUBLIC_API_URL:'https://owner-preview-example.vercel.app',INCOME_ANDROID_RELEASE_HOST:'owner-preview-example.vercel.app'},
    {EXPO_PUBLIC_SUPABASE_URL:''}
  ]) withEnv({...release,...patch}, () => assert.throws(() => readConfig({config:base})));
});
test('store package is separate from preview APK and disables Android backup', () => withEnv(release, () => {
  const result=readConfig({config:base});
  assert.equal(result.android.package,'com.incomeoptimizer.app');
  assert.equal(result.android.versionCode,23);
  assert.equal(result.android.allowBackup,false);
  assert.ok(result.android.blockedPermissions.includes('android.permission.READ_EXTERNAL_STORAGE'));
}));
