import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const configuredCodeLength = process.env.EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH || '6';
export const emailCodeLength = Number(configuredCodeLength);
export const turnstileSiteKey = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY || '';
if (turnstileSiteKey && !/^[a-zA-Z0-9_-]{10,100}$/.test(turnstileSiteKey)) {
  throw new Error('Configure a valid Turnstile public site key.');
}
export const existingAccountsOnly = process.env.EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY === '1';

if (!/^(6|7|8|9|10)$/.test(configuredCodeLength)) {
  throw new Error('Set the email code length to match Supabase (6–10 digits).');
}
if ((url || key) && (!url || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)
    || !key?.startsWith('sb_publishable_'))) {
  throw new Error('Configure the Supabase project URL and publishable key.');
}

export const socialProviders = Platform.OS === 'web' ? (['google', 'github'] as const).filter(
  (provider) => (process.env.EXPO_PUBLIC_AUTH_PROVIDERS || '').split(',').includes(provider),
) : [];
export type SocialProvider = typeof socialProviders[number];

// The browser needs the short-lived OAuth verifier across the provider redirect.
// Ledger sessions themselves remain in memory, including on native Expo.
const memory = new Map<string, string>();
const verifier = (name: string) => socialProviders.length > 0 && name.endsWith('-code-verifier')
  && typeof window !== 'undefined';
const storage = {
  getItem: (name: string) => verifier(name) ? window.sessionStorage.getItem(name) : (memory.get(name) ?? null),
  setItem: (name: string, data: string) => {
    if (verifier(name)) window.sessionStorage.setItem(name, data);
    else memory.set(name, data);
  },
  removeItem: (name: string) => {
    if (verifier(name)) window.sessionStorage.removeItem(name);
    else memory.delete(name);
  },
};

export const auth = url && key ? createClient(url, key, {
  auth: { storage, persistSession: socialProviders.length > 0, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'pkce' },
}).auth : undefined;

// A recovery code must not open the ledger. Its session only changes the password.
export function createRecoveryAuth() {
  if (!url || !key) throw new Error('Account service is unavailable.');
  return createClient(url, key, {
    auth: {
      storageKey: 'income-password-recovery',
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    },
  }).auth;
}

export function takeSocialCallback() {
  if (!socialProviders.length || typeof window === 'undefined') return;
  const current = new URL(window.location.href);
  const code = current.searchParams.get('code');
  const failed = current.searchParams.has('error') || current.searchParams.has('error_code');
  if (!code && !failed) return;
  // Do not leave temporary authorization data in browser history.
  window.history.replaceState(null, '', current.pathname);
  return { code, failed };
}
