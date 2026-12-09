import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if ((url || key) && (!url || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)
    || !key?.startsWith('sb_publishable_'))) {
  throw new Error('Configure the Supabase project URL and publishable key.');
}

export const auth = url && key ? createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
}).auth : undefined;
