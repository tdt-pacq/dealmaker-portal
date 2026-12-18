import portalIdentity from '../../../../shared/analyzerIdentity.cjs';

export const PORTAL_IDENTITY_DOMAIN = portalIdentity.PORTAL_IDENTITY_DOMAIN;
export const portalIdentityEmail = portalIdentity.portalIdentityEmail;

export const ALLOWED_DOMAINS = ['petersonacquisitions.com', 'thedealteam.co'];

// Deal Engine automation account. Clear this constant to revoke password sign-in.
// Disabling the user in the Firebase console revokes it as well.
export const ALLOWED_SERVICE_EMAIL = 'deal-engine@thedealteam.co';

export const isAllowed = email => ALLOWED_DOMAINS.some(d => email.endsWith('@' + d));

export const isPasswordSignIn = signInProvider => signInProvider === 'password';

function tokenClaims(user, claims) {
  if (claims && typeof claims === 'object') return claims;
  if (user?.claims && typeof user.claims === 'object') return user.claims;
  return null;
}

export function isPortalCustomSignIn(signInProvider, claims) {
  return signInProvider === 'custom' && claims?.portalUser === true;
}

export function isAnalyzerUserAllowed(user, signInProvider, claims) {
  const resolved = tokenClaims(user, claims);
  if (signInProvider === 'custom') {
    return isPortalCustomSignIn(signInProvider, resolved);
  }
  const email = typeof user?.email === 'string' ? user.email.trim() : '';
  if (!email) return false;
  if (isPasswordSignIn(signInProvider)) {
    return email.toLowerCase() === ALLOWED_SERVICE_EMAIL.toLowerCase();
  }
  return isAllowed(email);
}

export function analyzerIdentityEmail(user, signInProvider, claims) {
  const resolved = tokenClaims(user, claims);
  if (isPortalCustomSignIn(signInProvider, resolved)) {
    return portalIdentityEmail({
      email: resolved.email,
      username: resolved.username,
    });
  }
  return typeof user?.email === 'string' ? user.email.trim() : '';
}

/** Session shape the analyzer uses for _savedBy, Delete, and the sidebar label. */
export function analyzerSessionUser(user, signInProvider, claims) {
  if (!isAnalyzerUserAllowed(user, signInProvider, claims)) return null;
  const resolved = tokenClaims(user, claims);
  if (isPortalCustomSignIn(signInProvider, resolved)) {
    const email = analyzerIdentityEmail(user, signInProvider, resolved);
    const displayName = String(resolved.displayName || resolved.username || user?.displayName || '').trim();
    return {
      email,
      displayName,
      uid: user?.uid || '',
      portalUser: true,
    };
  }
  return {
    email: typeof user?.email === 'string' ? user.email.trim() : '',
    displayName: user?.displayName || '',
    uid: user?.uid || '',
    portalUser: false,
  };
}

export function ownsSavedDeal(savedBy, identityEmail) {
  const saved = String(savedBy || '').trim().toLowerCase();
  const identity = String(identityEmail || '').trim().toLowerCase();
  return saved !== '' && saved === identity;
}

// Used only when the ID token's sign-in provider cannot be read.
// A password-only account stays on the service-email rule. An account that
// also has Google keeps the domain rule.
export function fallbackSignInProvider(user) {
  const ids = (user?.providerData || []).map(p => p && p.providerId).filter(Boolean);
  if (ids.length === 1) return ids[0];
  if (ids.includes('custom')) return 'custom';
  if (ids.includes('password') && ids.every(id => id === 'password')) return 'password';
  return ids.find(id => id !== 'password') || '';
}
