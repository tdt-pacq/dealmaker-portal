const crypto = require('crypto');
const { portalIdentityEmail } = require('../shared/analyzerIdentity.cjs');

const FIREBASE_AUDIENCE = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';
const TOKEN_TTL_SECONDS = 60 * 60;

class FirebaseTokenConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FirebaseTokenConfigError';
    this.code = 'FIREBASE_TOKEN_CONFIG';
  }
}

function loadServiceAccount(raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
  if (raw == null || String(raw).trim() === '') {
    throw new FirebaseTokenConfigError('FIREBASE_SERVICE_ACCOUNT_JSON is not set');
  }
  let parsed;
  try {
    parsed = JSON.parse(String(raw));
  } catch {
    throw new FirebaseTokenConfigError('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new FirebaseTokenConfigError('FIREBASE_SERVICE_ACCOUNT_JSON must be an object');
  }
  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  let privateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  if (!clientEmail || !privateKey) {
    throw new FirebaseTokenConfigError('FIREBASE_SERVICE_ACCOUNT_JSON is missing client_email or private_key');
  }
  privateKey = privateKey.replace(/\\n/g, '\n');
  if (!privateKey.includes('-----BEGIN')) {
    throw new FirebaseTokenConfigError('FIREBASE_SERVICE_ACCOUNT_JSON private_key is not a PEM key');
  }
  const privateKeyId = typeof parsed.private_key_id === 'string' && parsed.private_key_id.trim()
    ? parsed.private_key_id.trim()
    : '';
  return { clientEmail, privateKey, privateKeyId };
}

function portalFirebaseUid(userId) {
  const raw = String(userId || '').trim();
  const safe = raw.replace(/[^A-Za-z0-9_-]/g, '');
  const uid = `portal_${safe}`;
  if (!safe || uid.length > 128) {
    throw new Error('Portal user id cannot be used as a Firebase uid');
  }
  return uid;
}

function portalTokenClaims(user) {
  const identityEmail = portalIdentityEmail({ email: user && user.email, username: user && user.username });
  const claims = {
    portalUser: true,
    portalUserId: String(user.id),
    username: String(user.username || ''),
    role: String(user.role || 'advisor'),
    displayName: String(user.display_name || user.username || ''),
  };
  if (identityEmail) claims.email = identityEmail;
  if (Buffer.byteLength(JSON.stringify(claims)) > 1000) {
    throw new Error('Firebase custom claims are too large');
  }
  return { claims, identityEmail };
}

function encodeJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function createFirebaseCustomToken({
  clientEmail,
  privateKey,
  privateKeyId,
  uid,
  claims,
  nowSeconds = Math.floor(Date.now() / 1000),
}) {
  if (!clientEmail || !privateKey) {
    throw new FirebaseTokenConfigError('Firebase service account is incomplete');
  }
  if (!uid || String(uid).length > 128) {
    throw new Error('Firebase uid must be 1–128 characters');
  }
  const header = { alg: 'RS256', typ: 'JWT' };
  if (privateKeyId) header.kid = privateKeyId;
  const iat = Math.floor(nowSeconds);
  const payload = {
    iss: clientEmail,
    sub: clientEmail,
    aud: FIREBASE_AUDIENCE,
    iat,
    exp: iat + TOKEN_TTL_SECONDS,
    uid: String(uid),
  };
  if (claims && typeof claims === 'object') payload.claims = claims;
  const signingInput = `${encodeJson(header)}.${encodeJson(payload)}`;
  let signature;
  try {
    signature = crypto.sign('RSA-SHA256', Buffer.from(signingInput), privateKey);
  } catch {
    throw new FirebaseTokenConfigError('FIREBASE_SERVICE_ACCOUNT_JSON private_key could not sign a token');
  }
  return `${signingInput}.${signature.toString('base64url')}`;
}

function mintPortalFirebaseToken(user, options = {}) {
  if (!user || !user.id) throw new Error('Portal user is required');
  const account = loadServiceAccount(options.serviceAccountJson);
  const uid = portalFirebaseUid(user.id);
  const { claims, identityEmail } = portalTokenClaims(user);
  const token = createFirebaseCustomToken({
    clientEmail: account.clientEmail,
    privateKey: account.privateKey,
    privateKeyId: account.privateKeyId,
    uid,
    claims,
    nowSeconds: options.nowSeconds,
  });
  return { token, uid, identityEmail };
}

module.exports = {
  FIREBASE_AUDIENCE,
  TOKEN_TTL_SECONDS,
  FirebaseTokenConfigError,
  loadServiceAccount,
  portalFirebaseUid,
  portalTokenClaims,
  createFirebaseCustomToken,
  mintPortalFirebaseToken,
};
