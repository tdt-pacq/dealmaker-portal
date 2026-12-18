import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchPortalFirebaseToken } from './portalFirebaseAuth.js';

function jsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  };
}

test('returns the custom token from a portal session', async () => {
  let seen;
  const result = await fetchPortalFirebaseToken({
    auth: 'abc123',
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return jsonResponse(200, {
        token: 'header.payload.sig',
        uid: 'portal_user-1',
        identityEmail: 'robin@petersonacquisitions.com',
      });
    },
  });
  assert.equal(result.status, 'ok');
  assert.equal(result.token, 'header.payload.sig');
  assert.equal(result.identityEmail, 'robin@petersonacquisitions.com');
  assert.equal(seen.url, '/api/analyzer/firebase-token');
  assert.equal(seen.init.method, 'GET');
  assert.equal(seen.init.headers.Authorization, 'Basic abc123');
});

test('a 503 is an unavailable fallback and does not throw', async () => {
  const result = await fetchPortalFirebaseToken({
    auth: 'abc123',
    fetchImpl: async () => jsonResponse(503, { error: 'Market Price Analyzer sign-in is not configured.' }),
  });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.token, undefined);
  assert.match(result.error, /not configured/);
});

test('network failures and empty tokens are errors, not a hang', async () => {
  const offline = await fetchPortalFirebaseToken({
    auth: 'abc123',
    fetchImpl: async () => { throw new Error('offline'); },
  });
  assert.equal(offline.status, 'error');

  const empty = await fetchPortalFirebaseToken({
    auth: 'abc123',
    fetchImpl: async () => jsonResponse(200, {}),
  });
  assert.equal(empty.status, 'error');
});

test('missing portal auth does not call the token endpoint', async () => {
  let called = false;
  const result = await fetchPortalFirebaseToken({
    auth: '',
    fetchImpl: async () => { called = true; return jsonResponse(200, { token: 'x' }); },
  });
  assert.equal(result.status, 'no-portal');
  assert.equal(called, false);
});

test('401 is unauthorized without throwing', async () => {
  const result = await fetchPortalFirebaseToken({
    auth: 'abc123',
    fetchImpl: async () => jsonResponse(401, { error: 'Authentication required' }),
  });
  assert.equal(result.status, 'unauthorized');
});
