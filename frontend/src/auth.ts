import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const configuredCodeLength = process.env.EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH || '6';
export const emailCodeLength = Number(configuredCodeLength);
export const existingAccountsOnly = process.env.EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY === '1';

if (!/^(6|7|8|9|10)$/.test(configuredCodeLength)) {
  throw new Error('Set the email code length to match Supabase (6–10 digits).');
}

if ((url || key) && (!url || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)
    || !key?.startsWith('sb_publishable_'))) {
  throw new Error('Configure the Supabase project URL and publishable key.');
}

export const auth = url && key ? createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
}).auth : undefined;
