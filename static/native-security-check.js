/* Token-only page embedded by the Android release. No ledger or credentials. */
(() => {
  const widget = document.getElementById('challenge');
  const status = document.getElementById('challenge-status');
  const send = (message) => {
    if (typeof window.ReactNativeWebView?.postMessage === 'function') {
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
  };
  const reset = () => {
    status.textContent = 'Security check failed or expired.';
    send({ kind: 'reset' });
  };
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.async = true;
  script.onerror = reset;
  script.onload = () => {
    if (!window.turnstile) return reset();
    try {
      window.turnstile.render(widget, {
        sitekey: widget.dataset.siteKey,
        size: 'flexible',
        callback: (token) => {
          status.textContent = '';
          send({ kind: 'token', token });
        },
        'expired-callback': reset,
        'error-callback': reset,
        'timeout-callback': reset,
      });
    } catch { reset(); }
  };
  document.head.appendChild(script);
})();
