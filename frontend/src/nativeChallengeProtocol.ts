// The native WebView is token-only. It must never load the ledger or accept
// arbitrary messages; Supabase still verifies every single-use provider token.
export const challengePath = '/native-security-check';
export const challengeOrigin = 'https://challenges.cloudflare.com';

export function challengeUrl(apiUrl: string | undefined): string | undefined {
  if (apiUrl !== 'https://income-optimizer-app.vercel.app') return undefined;
  return apiUrl + challengePath;
}

export function challengeNavigation(url: string, page: string): boolean {
  if (url === page) return true;
  try {
    const target = new URL(url);
    return target.origin === challengeOrigin && !target.username && !target.password;
  } catch {
    return false;
  }
}

export function challengeMessage(url: string, page: string, data: string, currentPage: string):
  { kind: 'token'; token: string } | { kind: 'reset' } | undefined {
  // Android's modern bridge reports the sender origin, not its full URL.
  // Pair it with the observed main-frame URL; older bridges report the URL.
  if (currentPage !== page || (url !== page && url !== new URL(page).origin && url !== new URL(page).origin + '/') || data.length > 2300) return undefined;
  try {
    const message = JSON.parse(data);
    if (message?.kind === 'token' && typeof message.token === 'string' &&
        /^[!-~]{1,2048}$/.test(message.token)) {
      return { kind: 'token', token: message.token };
    }
    if (message?.kind === 'reset') return { kind: 'reset' };
  } catch { /* Ignore malformed or unrelated bridge messages. */ }
}
