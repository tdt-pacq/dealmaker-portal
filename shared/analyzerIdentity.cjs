// Identity string stored on shared analyzer deals (_savedBy).
// A mapped portal email keeps Delete / own-save on deals saved under that
// address. With no email, every broker still gets a stable fallback.

const PORTAL_IDENTITY_DOMAIN = 'petersonacquisitions.com';

function portalIdentityEmail({ email, username } = {}) {
  const trimmed = typeof email === 'string' ? email.trim() : '';
  if (trimmed) return trimmed;
  const name = typeof username === 'string' ? username.trim().toLowerCase() : '';
  if (!name) return '';
  const local = name.replace(/[^a-z0-9._+-]/g, '');
  if (!local) return '';
  return `${local}@${PORTAL_IDENTITY_DOMAIN}`;
}

module.exports = { PORTAL_IDENTITY_DOMAIN, portalIdentityEmail };
