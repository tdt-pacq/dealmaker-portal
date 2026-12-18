import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_SERVICE_EMAIL,
  analyzerSessionUser,
  fallbackSignInProvider,
  isAnalyzerUserAllowed,
  ownsSavedDeal,
  portalIdentityEmail,
} from './analyzerAccess.js';

const user = (email, providers) => ({
  email,
  providerData: providers.map(providerId => ({ providerId })),
});

test('the service email constant is the Deal Engine account', () => {
  assert.equal(ALLOWED_SERVICE_EMAIL, 'deal-engine@thedealteam.co');
});

test('Google users keep the domain allowlist', () => {
  assert.equal(isAnalyzerUserAllowed(user('a@thedealteam.co', ['google.com']), 'google.com'), true);
  assert.equal(isAnalyzerUserAllowed(user('a@petersonacquisitions.com', ['google.com']), 'google.com'), true);
  assert.equal(isAnalyzerUserAllowed(user('a@gmail.com', ['google.com']), 'google.com'), false);
});

test('password sign-in allows only the service account, case-insensitively', () => {
  assert.equal(isAnalyzerUserAllowed(user('deal-engine@thedealteam.co', ['password']), 'password'), true);
  assert.equal(isAnalyzerUserAllowed(user('  Deal-Engine@TheDealTeam.co  ', ['password']), 'password'), true);
});

test('other password users are denied even on an allowed domain', () => {
  assert.equal(isAnalyzerUserAllowed(user('advisor@thedealteam.co', ['password']), 'password'), false);
  assert.equal(isAnalyzerUserAllowed(user('advisor@petersonacquisitions.com', ['password']), 'password'), false);
  assert.equal(isAnalyzerUserAllowed(user('someone@gmail.com', ['password']), 'password'), false);
});

test('Google sign-in still uses the domain rule when password is also linked', () => {
  const linked = user('advisor@thedealteam.co', ['google.com', 'password']);
  assert.equal(isAnalyzerUserAllowed(linked, 'google.com'), true);
  assert.equal(isAnalyzerUserAllowed(linked, 'password'), false);
});

test('a missing email is denied', () => {
  assert.equal(isAnalyzerUserAllowed({ email: null, providerData: [{ providerId: 'google.com' }] }, 'google.com'), false);
  assert.equal(isAnalyzerUserAllowed({ email: '   ', providerData: [{ providerId: 'password' }] }, 'password'), false);
});

test('fallback treats a password-only account as password', () => {
  assert.equal(fallbackSignInProvider(user('deal-engine@thedealteam.co', ['password'])), 'password');
  assert.equal(fallbackSignInProvider(user('a@thedealteam.co', ['google.com'])), 'google.com');
  assert.equal(fallbackSignInProvider(user('a@thedealteam.co', ['google.com', 'password'])), 'google.com');
  assert.equal(fallbackSignInProvider(user('a@thedealteam.co', ['custom'])), 'custom');
  assert.equal(fallbackSignInProvider({ email: '', providerData: [] }), '');
});

test('custom-token portal logins are allowed without a Google email', () => {
  const portal = { email: null, uid: 'portal_user-robin', providerData: [] };
  const claims = {
    portalUser: true,
    portalUserId: 'user-robin',
    username: 'robin',
    role: 'advisor',
    displayName: 'Robin',
    email: 'robin@petersonacquisitions.com',
  };
  assert.equal(isAnalyzerUserAllowed(portal, 'custom', claims), true);
  assert.equal(isAnalyzerUserAllowed({ email: null, claims: { portalUser: true } }, 'custom'), true);
  assert.equal(isAnalyzerUserAllowed(user('robin@petersonacquisitions.com', ['custom']), 'custom', {}), false);
  assert.equal(isAnalyzerUserAllowed(user('outsider@gmail.com', ['custom']), 'custom', { portalUser: false }), false);

  const session = analyzerSessionUser(portal, 'custom', claims);
  assert.deepEqual(session, {
    email: 'robin@petersonacquisitions.com',
    displayName: 'Robin',
    uid: 'portal_user-robin',
    portalUser: true,
  });
});

test('a mapped email wins and a blank email falls back to the portal username', () => {
  assert.equal(portalIdentityEmail({ email: '  Robin@TheDealTeam.co ', username: 'robin' }), 'Robin@TheDealTeam.co');
  assert.equal(portalIdentityEmail({ email: '', username: 'Robin' }), 'robin@petersonacquisitions.com');
  assert.equal(portalIdentityEmail({ email: null, username: '' }), '');

  const session = analyzerSessionUser(
    { email: null, uid: 'portal_lee' },
    'custom',
    { portalUser: true, username: 'lee', displayName: 'Lee' },
  );
  assert.equal(session.email, 'lee@petersonacquisitions.com');
  assert.equal(session.portalUser, true);
  assert.equal(analyzerSessionUser(user('a@gmail.com', ['google.com']), 'google.com', { portalUser: true }), null);
});

test('deal ownership matches the identity email without caring about case', () => {
  assert.equal(ownsSavedDeal('Robin@TheDealTeam.co', 'robin@thedealteam.co'), true);
  assert.equal(ownsSavedDeal('robin@petersonacquisitions.com', 'robin@petersonacquisitions.com'), true);
  assert.equal(ownsSavedDeal('other@thedealteam.co', 'robin@thedealteam.co'), false);
  assert.equal(ownsSavedDeal('', 'robin@thedealteam.co'), false);
  assert.equal(ownsSavedDeal('robin@thedealteam.co', ''), false);
});
