const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dbFile = path.join(os.tmpdir(), `pacq-readonly-${process.pid}.db`);
for (const suffix of ['', '-shm', '-wal']) {
  try { fs.unlinkSync(dbFile + suffix); } catch (_) { /* fresh file */ }
}

process.env.DB_PATH = dbFile;
process.env.NODE_ENV = 'test';
process.env.ANTHROPIC_API_KEY = 'test-key-not-used';
process.env.READONLY_USERNAME = 'readonly-bot';
process.env.READONLY_PASSWORD = 'readonly-secret-value';
delete process.env.READONLY_PASSWORD_HASH;
delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

const bcrypt = require('bcryptjs');
const { getDb } = require('./database');
const { createApp } = require('./app');
const { timingSafeEqualString } = require('./auth');
const {
  decodeDocument,
  parseServiceAccount,
  listAnalyzerDeals,
  getAnalyzerDeal,
  resetAnalyzerTokenCache,
} = require('./analyzerLibrary');

const TEAM_PASSWORD = 'team-secret-value';

function insertUser({ id, username, password, role }) {
  const now = new Date().toISOString();
  getDb().prepare(`
    INSERT INTO users (id, username, display_name, password_hash, role, active, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `).run(id, username, username, bcrypt.hashSync(password, 4), role, now);
}

insertUser({ id: 'user-michael', username: 'michael', password: TEAM_PASSWORD, role: 'admin' });

function basic(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
}

function mountFor(file) {
  const mounts = {
    'analyzerDeals.js': '/api/analyzer',
    'analyzerReport.js': '/api/analyzer',
    'buyer-intel.js': '/api/buyer-intel',
    'deal-documents.js': '/api/deals',
    'deal-finder.js': '/api/deal-finder',
    'deals.js': '/api/deals',
    'discovery.js': '/api/discovery',
    'export.js': '/api/export',
    'extract.js': '/api/extract',
    'generate.js': '/api/generate',
    'otp.js': '/api/otp',
    'proposals.js': '/api/proposals',
    'redact.js': '/api/redact',
    'success-plans.js': '/api/success-plans',
    'users.js': '/api/users',
  };
  return mounts[file] || null;
}

function fillParams(routePath) {
  return routePath
    .replace(/:dealId/g, 'deal-1')
    .replace(/:jobId/g, 'job-1')
    .replace(/:token/g, 'abcdefghijklmnopqrstuvwxyz')
    .replace(/:kind/g, 'flyer')
    .replace(/:type/g, 'flyer')
    .replace(/:id/g, 'deal-1');
}

function mutatingRoutes() {
  const routesDir = path.join(__dirname, 'routes');
  const found = [];
  for (const file of fs.readdirSync(routesDir)) {
    if (!file.endsWith('.js')) continue;
    const mount = mountFor(file);
    if (!mount) throw new Error(`No mount mapped for ${file}`);
    const source = fs.readFileSync(path.join(routesDir, file), 'utf8');
    const re = /router\.(post|put|patch|delete)\(\s*'([^']+)'/g;
    let match;
    while ((match = re.exec(source))) {
      found.push({
        method: match[1].toUpperCase(),
        path: `${mount}${fillParams(match[2])}`.replace(/\/{2,}/g, '/'),
      });
    }
  }
  const appSource = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const appRe = /app\.(post|put|patch|delete)\(\s*'([^']+)'/g;
  let appMatch;
  while ((appMatch = appRe.exec(appSource))) {
    found.push({ method: appMatch[1].toUpperCase(), path: fillParams(appMatch[2]) });
  }
  return found;
}

function isViewPost(method, routePath) {
  return method === 'POST' && (
    routePath === '/api/analyzer/report.pdf'
    || routePath === '/api/generate/summary'
  );
}

let server;
let base;

test('setup', async () => {
  const app = createApp();
  server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

async function request(method, routePath, { username, password, body, raw } = {}) {
  const headers = {};
  if (username) headers.authorization = basic(username, password);
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}${routePath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : raw,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text };
}

test('constant-time string compare matches equal and unequal values', () => {
  assert.equal(timingSafeEqualString('readonly-secret-value', 'readonly-secret-value'), true);
  assert.equal(timingSafeEqualString('readonly-secret-value', 'readonly-secret-valuE'), false);
  assert.equal(timingSafeEqualString('short', 'much-longer-password'), false);
  assert.equal(timingSafeEqualString('', ''), true);
});

test('read-only login works and reports the read-only role', async () => {
  const me = await request('GET', '/api/users/me', {
    username: 'readonly-bot',
    password: 'readonly-secret-value',
  });
  assert.equal(me.status, 200);
  assert.equal(me.json.role, 'readonly');
  assert.equal(me.json.username, 'readonly-bot');
  assert.equal(me.json.display_name, 'Read-only');
  assert.equal('password' in me.json, false);
  assert.equal('password_hash' in me.json, false);

  const deals = await request('GET', '/api/deals', {
    username: 'Readonly-Bot',
    password: 'readonly-secret-value',
  });
  assert.equal(deals.status, 200);
  assert.ok(Array.isArray(deals.json));

  const row = getDb().prepare('SELECT id FROM users WHERE username = ?').get('readonly-bot');
  assert.equal(row, undefined);
});

test('read-only writes return 403 on every mutating route', async () => {
  const routes = mutatingRoutes();
  assert.ok(routes.length >= 30, `expected the full write surface, got ${routes.length}`);
  const seen = new Set();
  for (const route of routes) {
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const res = await request(route.method, route.path, {
      username: 'readonly-bot',
      password: 'readonly-secret-value',
      body: { deal_name: 'Should not save', state: { dealName: 'View' } },
    });
    if (isViewPost(route.method, route.path)) {
      assert.notEqual(res.status, 403, `${key} is a view and should not be forbidden`);
      assert.notEqual(res.status, 401, key);
    } else {
      assert.equal(res.status, 403, `${key} -> ${res.status} ${res.text}`);
      assert.match(res.json.error, /read-only|Read-only|Analyzer deals are read-only/i);
    }
  }
});

test('read-only can open saved pages and the unconfigured analyzer library', async () => {
  const auth = { username: 'readonly-bot', password: 'readonly-secret-value' };
  const deals = await request('GET', '/api/deals', auth);
  assert.equal(deals.status, 200);
  const plans = await request('GET', '/api/success-plans', auth);
  assert.notEqual(plans.status, 401);
  assert.notEqual(plans.status, 403);
  const proposals = await request('GET', '/api/proposals', auth);
  assert.equal(proposals.status, 200);
  const discovery = await request('GET', '/api/discovery/recent', auth);
  assert.equal(discovery.status, 200);
  const finder = await request('GET', '/api/deal-finder', auth);
  assert.equal(finder.status, 200);
  const library = await request('GET', '/api/analyzer/deals', auth);
  assert.equal(library.status, 503);
  assert.equal(library.json.error, 'Analyzer library is not configured');
  const users = await request('GET', '/api/users', auth);
  assert.equal(users.status, 403);
});

test('team login is unchanged and can still write', async () => {
  const created = await request('POST', '/api/deals', {
    username: 'michael',
    password: TEAM_PASSWORD,
    body: { deal_name: 'Team Deal' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.deal_name, 'Team Deal');
  assert.equal(created.json.advisor_name, 'michael');

  const me = await request('GET', '/api/users/me', {
    username: 'michael',
    password: TEAM_PASSWORD,
  });
  assert.equal(me.status, 200);
  assert.equal(me.json.role, 'admin');

  const library = await request('GET', '/api/analyzer/deals', {
    username: 'michael',
    password: TEAM_PASSWORD,
  });
  assert.equal(library.status, 403);

  const missing = await request('GET', '/api/deals');
  assert.equal(missing.status, 401);
  const bad = await request('GET', '/api/deals', { username: 'michael', password: 'nope' });
  assert.equal(bad.status, 401);
});

test('an existing portal username keeps its own password and role', async () => {
  insertUser({
    id: 'user-collision',
    username: 'readonly-bot',
    password: 'portal-password',
    role: 'admin',
  });
  try {
    const asPortal = await request('GET', '/api/users/me', {
      username: 'readonly-bot',
      password: 'portal-password',
    });
    assert.equal(asPortal.status, 200);
    assert.equal(asPortal.json.role, 'admin');
    assert.equal(asPortal.json.id, 'user-collision');

    const asEnv = await request('GET', '/api/users/me', {
      username: 'readonly-bot',
      password: 'readonly-secret-value',
    });
    assert.equal(asEnv.status, 401);
  } finally {
    getDb().prepare('DELETE FROM users WHERE id = ?').run('user-collision');
  }

  const restored = await request('GET', '/api/users/me', {
    username: 'readonly-bot',
    password: 'readonly-secret-value',
  });
  assert.equal(restored.status, 200);
  assert.equal(restored.json.role, 'readonly');
});

test('bcrypt hash env authenticates and plaintext is ignored while the hash is set', async () => {
  const hash = bcrypt.hashSync('hash-secret-value', 4);
  process.env.READONLY_PASSWORD_HASH = hash;
  try {
    const hashed = await request('GET', '/api/users/me', {
      username: 'readonly-bot',
      password: 'hash-secret-value',
    });
    assert.equal(hashed.status, 200);
    assert.equal(hashed.json.role, 'readonly');
    const plaintext = await request('GET', '/api/users/me', {
      username: 'readonly-bot',
      password: 'readonly-secret-value',
    });
    assert.equal(plaintext.status, 401);
  } finally {
    delete process.env.READONLY_PASSWORD_HASH;
  }
});

test('read-only login is off when the env vars are unset', async () => {
  const previousUser = process.env.READONLY_USERNAME;
  const previousPass = process.env.READONLY_PASSWORD;
  delete process.env.READONLY_USERNAME;
  delete process.env.READONLY_PASSWORD;
  delete process.env.READONLY_PASSWORD_HASH;
  try {
    const denied = await request('GET', '/api/deals', {
      username: 'readonly-bot',
      password: 'readonly-secret-value',
    });
    assert.equal(denied.status, 401);
    const team = await request('POST', '/api/deals', {
      username: 'michael',
      password: TEAM_PASSWORD,
      body: { deal_name: 'Still writable' },
    });
    assert.equal(team.status, 201);
    const count = getDb().prepare('SELECT COUNT(*) AS n FROM users').get();
    assert.equal(count.n, 1);
  } finally {
    process.env.READONLY_USERNAME = previousUser;
    process.env.READONLY_PASSWORD = previousPass;
  }
});

test('analyzer proxy reads Firestore and rejects a write URL', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const account = {
    type: 'service_account',
    project_id: 'qsi-analyzer',
    client_email: 'portal-readonly@qsi-analyzer.iam.gserviceaccount.com',
    private_key: pem,
  };
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET' });
    if (String(url).includes('oauth2.googleapis.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'test-token', expires_in: 3600 }),
      };
    }
    if (String(url).endsWith(':runQuery')) {
      return {
        ok: true,
        status: 200,
        json: async () => ([{
          document: {
            name: 'projects/qsi-analyzer/databases/(default)/documents/deals/barry-s-concrete',
            fields: {
              dealName: { stringValue: "Barry's Concrete" },
              _savedByName: { stringValue: 'Robin' },
              _savedAt: { timestampValue: '2026-05-01T15:04:05.000Z' },
              years: { arrayValue: { values: [{ mapValue: { fields: { year: { integerValue: '2024' } } } }] } },
            },
          },
        }]),
      };
    }
    if (String(url).endsWith('/deals/barry-s-concrete')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          name: 'projects/qsi-analyzer/databases/(default)/documents/deals/barry-s-concrete',
          fields: {
            dealName: { stringValue: "Barry's Concrete" },
            advisorName: { stringValue: 'Robin' },
            _savedAt: { timestampValue: '2026-05-01T15:04:05.000Z' },
          },
        }),
      };
    }
    throw new Error(`unexpected Firestore call ${options.method} ${url}`);
  };

  resetAnalyzerTokenCache();
  const env = { FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(account) };
  const listed = await listAnalyzerDeals({ env, fetchImpl, nowMs: Date.parse('2026-06-01T00:00:00Z') });
  assert.equal(listed.deals.length, 1);
  assert.equal(listed.deals[0].id, 'barry-s-concrete');
  assert.equal(listed.deals[0].dealName, "Barry's Concrete");
  assert.equal(listed.deals[0]._savedAt, Date.parse('2026-05-01T15:04:05.000Z'));
  assert.equal(listed.deals[0].years, undefined);

  const deal = await getAnalyzerDeal('barry-s-concrete', { env, fetchImpl, nowMs: Date.parse('2026-06-01T00:00:00Z') });
  assert.equal(deal.advisorName, 'Robin');
  assert.equal(calls.filter(call => call.method !== 'GET' && call.method !== 'POST').length, 0);
  assert.equal(calls.some(call => /:(commit|batchWrite)|:delete|documents:write/.test(call.url)), false);

  await assert.rejects(
    () => getAnalyzerDeal('../secrets', { env, fetchImpl }),
    (err) => err.status === 400
  );
});

test('service account JSON for another project is refused', () => {
  const parsed = parseServiceAccount(JSON.stringify({
    type: 'service_account',
    project_id: 'some-other-project',
    client_email: 'x@some-other-project.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n',
  }));
  assert.equal(parsed, null);
});

test('firestore value decoder keeps nested deal fields', () => {
  const deal = decodeDocument({
    name: 'projects/qsi-analyzer/databases/(default)/documents/deals/barry-s-concrete',
    fields: {
      dealName: { stringValue: "Barry's Concrete" },
      active: { booleanValue: true },
      asking: { doubleValue: 1250000 },
      notes: { nullValue: null },
    },
  });
  assert.deepEqual(deal, {
    id: 'barry-s-concrete',
    dealName: "Barry's Concrete",
    active: true,
    asking: 1250000,
    notes: null,
  });
});

test('teardown', async () => {
  if (server) {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});
