import { createElement, useEffect, useRef, useState } from 'react';

type Turnstile = {
  render: (target: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
type SiteWindow = Window & { turnstile?: Turnstile };
let loading: Promise<Turnstile> | undefined;

function provider(): Promise<Turnstile> {
  const current = window as SiteWindow;
  if (current.turnstile) return Promise.resolve(current.turnstile);
  if (loading) return loading;
  loading = new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    const fail = () => { clearTimeout(timeout); script.remove(); loading = undefined; reject(new Error('Security check could not load.')); };
    const timeout = setTimeout(fail, 15000);
    script.onload = () => {
      clearTimeout(timeout);
      if (current.turnstile) resolve(current.turnstile);
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return loading;
}

export function Challenge({siteKey, onToken}: {siteKey: string; onToken: (token: string) => void}) {
  const target = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let mounted = true;
    let widget: string | undefined;
    let service: Turnstile | undefined;
    void provider().then(api => {
      if (!mounted || !target.current) return;
      service = api;
      widget = api.render(target.current, {
        sitekey: siteKey,
        callback: (token: string) => { if (mounted) { setError(false); onToken(token); } },
        'expired-callback': () => { if (mounted) onToken(''); },
        'error-callback': () => { if (mounted) { onToken(''); setError(true); } },
        size: 'flexible',
      });
    }).catch(() => { if (mounted) { onToken(''); setError(true); } });
    return () => {
      mounted = false;
      if (widget) service?.remove(widget);
    };
  }, [siteKey, onToken]);
  return createElement('div', null,
    createElement('div', { ref: target, 'aria-label': 'Security check' }),
    error ? createElement('p', { role: 'alert' }, 'Security check failed to load. Reload and try again.') : null);
}
