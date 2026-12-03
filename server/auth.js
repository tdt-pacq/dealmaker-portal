require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { getDb } = require('./database');

// GET /api/proposals/t/:token is the only unauthenticated API: sellers/spouse/CPA
// open an unguessable share URL. All other /api routes stay behind Basic Auth.
const PUBLIC_PROPOSAL_SHARE_RE = /^\/(?:api\/)?proposals\/t\/[A-Za-z0-9_-]+\/?$/;

// Posts that render a view and do not persist. Everything else that mutates
// is rejected for the read-only account.
const READONLY_VIEW_POSTS = new Set([
  '/analyzer/report.pdf',
  '/generate/summary',
]);

const BCRYPT_HASH_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

let readonlyWarn = '';

function isPublicProposalShare(req) {
  return req.method === 'GET' && PUBLIC_PROPOSAL_SHARE_RE.test(req.path || '');
}

function parseBasicCreds(authHeader) {
  if (!authHeader || !authHeader.startsWith('Basic ')) return null;
  const [username, ...rest] = Buffer.from(authHeader.slice(6), 'base64').toString().split(':');
  const password = rest.join(':');
  if (!username || !password) return null;
  return { username, password };
}

function timingSafeEqualString(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  const len = Math.max(left.length, right.length, 1);
  const leftPad = Buffer.alloc(len);
  const rightPad = Buffer.alloc(len);
  left.copy(leftPad);
  right.copy(rightPad);
  return crypto.timingSafeEqual(leftPad, rightPad) && left.length === right.length;
}

function warnReadonlyOnce(message) {
  if (readonlyWarn === message) return;
  readonlyWarn = message;
  console.warn(message);
}

function isBcryptHash(value) {
  return BCRYPT_HASH_RE.test(value);
}

// Enabled only when READONLY_USERNAME and either READONLY_PASSWORD_HASH
// or READONLY_PASSWORD are set. Unset means the feature is off.
// A hash wins when both password vars are set.
function readReadonlyConfig() {
  const username = String(process.env.READONLY_USERNAME || '').trim().toLowerCase();
  const passwordHash = String(process.env.READONLY_PASSWORD_HASH || '').trim();
  const password = process.env.READONLY_PASSWORD;
  if (!username) return null;
  if (passwordHash) {
    if (!isBcryptHash(passwordHash)) {
      warnReadonlyOnce('[Auth] Read-only login is off (READONLY_PASSWORD_HASH is not a bcrypt hash).');
      return null;
    }
    return { username, passwordHash };
  }
  if (typeof password === 'string' && password.length > 0) {
    return { username, password };
  }
  warnReadonlyOnce('[Auth] Read-only login is off (set READONLY_PASSWORD or READONLY_PASSWORD_HASH).');
  return null;
}

function lookupReadonlyAccount(username, password) {
  const account = readReadonlyConfig();
  if (!account) return null;
  const userMatch = timingSafeEqualString(
    String(username || '').trim().toLowerCase(),
    account.username
  );
  let passMatch = false;
  if (account.passwordHash) {
    try {
      passMatch = bcrypt.compareSync(password, account.passwordHash);
    } catch {
      passMatch = false;
    }
  } else {
    passMatch = timingSafeEqualString(password, account.password);
  }
  if (!userMatch || !passMatch) return null;
  return {
    id: 'readonly',
    username: account.username,
    display_name: 'Read-only',
    role: 'readonly',
  };
}

function lookupUser(username, password) {
  const user = getDb()
    .prepare('SELECT * FROM users WHERE username = ? AND active = 1')
    .get(String(username || '').toLowerCase());

  // An existing portal account always wins. A matching env username must not
  // change that account's role or password.
  if (user) {
    if (!bcrypt.compareSync(password, user.password_hash)) return null;
    return { id: user.id, username: user.username, display_name: user.display_name, role: user.role };
  }
  return lookupReadonlyAccount(username, password);
}

function apiPath(req) {
  const path = String(req.path || '').split('?')[0].replace(/\/+$/, '') || '/';
  if (path !== '/') return path;
  const raw = String(req.originalUrl || '').split('?')[0];
  const stripped = raw.startsWith('/api/') ? raw.slice(4) : raw;
  return stripped.replace(/\/+$/, '') || '/';
}

function isReadonlyViewPost(req) {
  if (req.method !== 'POST') return false;
  return READONLY_VIEW_POSTS.has(apiPath(req));
}

// Middleware that requires admin role (use after basicAuth).
function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

function rejectReadonlyWrites(req, res, next) {
  if (req.user?.role !== 'readonly') return next();
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (isReadonlyViewPost(req)) return next();
  return res.status(403).json({ error: 'Read-only account cannot change data' });
}

// Per-user Basic Auth middleware.
// Decodes Authorization: Basic base64(username:password), looks up the user
// in the users table, verifies bcrypt hash, and sets req.user for downstream routes.
// Public proposal share GET never 401s: missing/invalid credentials still proceed
// as an anonymous viewer. Valid broker credentials attach req.user so the same
// endpoint can return the editable packet.
function basicAuth(req, res, next) {
  if (isPublicProposalShare(req)) {
    const creds = parseBasicCreds(req.headers['authorization']);
    if (creds) {
      const user = lookupUser(creds.username, creds.password);
      if (user) req.user = user;
    }
    return next();
  }

  const creds = parseBasicCreds(req.headers['authorization']);
  if (!creds) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const user = lookupUser(creds.username, creds.password);
  if (!user) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }

  req.user = user;
  next();
}

module.exports = {
  basicAuth,
  requireAdmin,
  rejectReadonlyWrites,
  isPublicProposalShare,
  timingSafeEqualString,
  lookupUser,
  readReadonlyConfig,
};
