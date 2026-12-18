const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const {
  FIREBASE_AUDIENCE,
  TOKEN_TTL_SECONDS,
  FirebaseTokenConfigError,
  loadServiceAccount,
  portalFirebaseUid,
  createFirebaseCustomToken,
  mintPortalFirebaseToken,
} = require('./firebaseCustomToken');

function keyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    publicKey,
  };
}

function decodePart(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

function accountJson(privatePem, { escapeNewlines = false } = {}) {
  const privateKey = escapeNewlines ? privatePem.replace(/\n/g, '\\n') : privatePem;
  return JSON.stringify({
    type: 'service_account',
    project_id: 'qsi-analyzer',
    private_key_id: 'key-123',
    private_key: privateKey,
    client_email: 'firebase-adminsdk@qsi-analyzer.iam.gserviceaccount.com',
  });
}

test('custom token is an RS256 JWT with Firebase audience, stable uid, and portal claims', () => {
  const { privatePem, publicKey } = keyPair();
  const now = 1_700_000_000;
  const user = {
    id: '6f1c1b2a-3d4e-5f60-8712-9abcde012345',
    username: 'robin',
    display_name: 'Robin',
    role: 'advisor',
    email: 'Robin@TheDealTeam.co',
  };
  const minted = mintPortalFirebaseToken(user, {
    serviceAccountJson: accountJson(privatePem),
    nowSeconds: now,
  });
  const again = mintPortalFirebaseToken(user, {
    serviceAccountJson: accountJson(privatePem),
    nowSeconds: now,
  });

  assert.equal(minted.uid, 'portal_6f1c1b2a-3d4e-5f60-8712-9abcde012345');
  assert.equal(minted.uid, portalFirebaseUid(user.id));
  assert.equal(again.uid, minted.uid);
  assert.equal(minted.identityEmail, 'Robin@TheDealTeam.co');

  const [encodedHeader, encodedPayload, encodedSig] = minted.token.split('.');
  const header = decodePart(encodedHeader);
  const payload = decodePart(encodedPayload);
  assert.equal(header.alg, 'RS256');
  assert.equal(header.typ, 'JWT');
  assert.equal(header.kid, 'key-123');
  assert.equal(payload.aud, FIREBASE_AUDIENCE);
  assert.equal(payload.iss, 'firebase-adminsdk@qsi-analyzer.iam.gserviceaccount.com');
  assert.equal(payload.sub, payload.iss);
  assert.equal(payload.iat, now);
  assert.equal(payload.exp, now + TOKEN_TTL_SECONDS);
  assert.equal(payload.uid, minted.uid);
  assert.deepEqual(payload.claims, {
    portalUser: true,
    portalUserId: user.id,
    username: 'robin',
    role: 'advisor',
    displayName: 'Robin',
    email: 'Robin@TheDealTeam.co',
  });
  assert.equal(payload.claims.password, undefined);
  assert.equal(payload.claims.password_hash, undefined);

  const signingInput = `${encodedHeader}.${encodedPayload}`;
  assert.equal(
    crypto.verify('RSA-SHA256', Buffer.from(signingInput), publicKey, Buffer.from(encodedSig, 'base64url')),
    true,
  );
  const tampered = `${encodedHeader}.${Buffer.from(JSON.stringify({ ...payload, uid: 'other' })).toString('base64url')}.${encodedSig}`;
  const [h, p, s] = tampered.split('.');
  assert.equal(
    crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')),
    false,
  );
});

test('a portal user with no email gets the username fallback in the email claim', () => {
  const { privatePem } = keyPair();
  const minted = mintPortalFirebaseToken({
    id: 'user-lee',
    username: 'Lee',
    display_name: 'Lee',
    role: 'admin',
    email: '   ',
  }, { serviceAccountJson: accountJson(privatePem), nowSeconds: 100 });
  assert.equal(minted.identityEmail, 'lee@petersonacquisitions.com');
  const payload = decodePart(minted.token.split('.')[1]);
  assert.equal(payload.claims.email, 'lee@petersonacquisitions.com');
  assert.equal(payload.claims.portalUser, true);
  assert.equal(payload.claims.role, 'admin');
});

test('double-escaped private keys still sign', () => {
  const { privatePem, publicKey } = keyPair();
  const token = createFirebaseCustomToken({
    ...loadServiceAccount(accountJson(privatePem, { escapeNewlines: true })),
    clientEmail: 'firebase-adminsdk@qsi-analyzer.iam.gserviceaccount.com',
    uid: 'portal_abc',
    claims: { portalUser: true },
    nowSeconds: 50,
  });
  const [h, p, s] = token.split('.');
  assert.equal(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')), true);
});

test('missing or invalid service account JSON throws a config error', () => {
  assert.throws(() => loadServiceAccount(undefined), FirebaseTokenConfigError);
  assert.throws(() => loadServiceAccount(''), FirebaseTokenConfigError);
  assert.throws(() => loadServiceAccount('{not json'), FirebaseTokenConfigError);
  assert.throws(() => loadServiceAccount(JSON.stringify({ client_email: 'a@b.c' })), FirebaseTokenConfigError);
  assert.throws(() => loadServiceAccount(JSON.stringify({
    client_email: 'a@b.c',
    private_key: 'not-a-pem',
  })), FirebaseTokenConfigError);
});
