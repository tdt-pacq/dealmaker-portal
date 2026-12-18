function readStoredAuth() {
  try {
    if (typeof sessionStorage === 'undefined') return '';
    return sessionStorage.getItem('pacq_auth') || '';
  } catch {
    return '';
  }
}

function clearStoredAuth() {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem('pacq_auth');
  } catch { /* private mode */ }
}

function reloadIfBrowser() {
  try {
    if (typeof window !== 'undefined' && window.location) window.location.reload();
  } catch { /* non-browser test */ }
}

/**
 * Ask the portal for a Firebase custom token.
 * status: 'ok' | 'unavailable' (503) | 'no-portal' | 'unauthorized' | 'error'
 * A 503 or network failure is a fallback to the existing analyzer sign-in screen.
 */
export async function fetchPortalFirebaseToken(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const auth = options.auth != null ? options.auth : readStoredAuth();
  if (!auth) return { status: 'no-portal' };

  let res;
  try {
    res = await fetchImpl('/api/analyzer/firebase-token', {
      method: 'GET',
      headers: { Authorization: `Basic ${auth}` },
      signal: options.signal || AbortSignal.timeout(15000),
    });
  } catch {
    return { status: 'error' };
  }

  let body = null;
  try { body = await res.json(); } catch { body = null; }

  if (res.status === 503) {
    return {
      status: 'unavailable',
      error: body && body.error ? body.error : 'Market Price Analyzer sign-in is not configured.',
    };
  }
  if (res.status === 401) {
    clearStoredAuth();
    reloadIfBrowser();
    return { status: 'unauthorized' };
  }
  if (!res.ok || !body || typeof body.token !== 'string' || !body.token) {
    return { status: 'error', statusCode: res.status };
  }
  return {
    status: 'ok',
    token: body.token,
    uid: typeof body.uid === 'string' ? body.uid : '',
    identityEmail: typeof body.identityEmail === 'string' ? body.identityEmail : '',
  };
}
