const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');

const dbFile = path.join(os.tmpdir(), `pacq-analyzer-firebase-${process.pid}.db`);
for (const suffix of ['', '-shm', '-wal']) {
  try { fs.unlinkSync(dbFile + suffix); } catch (_) { /* fresh file */ }
}
process.env.DB_PATH = dbFile;
process.env.NODE_ENV = 'test';
delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

const { getDb } = require('./database');
const { basicAuth } = require('./auth');
const analyzerFirebaseRouter = require('./routes/analyzerFirebase');
const { FIREBASE_AUDIENCE } = require('./firebaseCustomToken');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const serviceJson = JSON.stringify({
  type: 'service_account',
  project_id: 'qsi-analyzer',
  private_key_id: 'route-key',
  private_key: privatePem,
  client_email: 'firebase-adminsdk@qsi-analyzer.iam.gserviceaccount.com',
});

function seedUser({ id, username, displayName, role, email, password }) {
  getDb().prepare(`
    INSERT INTO users (id, username, display_name, password_hash, role, active, email, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
  `).run(id, username, displayName, bcrypt.hashSync(password, 4), role, email, new Date().toISOString());
}

seedUser({
  id: 'user-robin',
  username: 'robin',
  displayName: 'Robin',
  role: 'advisor',
  email: null,
  password: 'robin-pass',
});
seedUser({
  id: 'user-michael',
  username: 'michael',
  displayName: 'Michael',
  role: 'admin',
  email: 'michael@thedealteam.co',
  password: 'michael-pass',
});

function app() {
  const server = express();
  server.use(express.json());
  server.use('/api', basicAuth);
  server.use('/api/analyzer', analyzerFirebaseRouter);
  return server;
}

async function getToken(username, password) {
  const server = app();
  const httpServer = await new Promise((resolve) => {
    const listening = server.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const { port } = httpServer.address();
  try {
    const headers = {};
    if (username) headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
    const res = await fetch(`http://127.0.0.1:${port}/api/analyzer/firebase-token`, { headers });
    const json = await res.json();
    return { status: res.status, json, cache: res.headers.get('cache-control') };
  } finally {
    await new Promise((resolve, reject) => httpServer.close((err) => (err ? reject(err) : resolve())));
  }
}

function payloadOf(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

test('firebase token endpoint', { concurrency: 1 }, async (t) => {
  await t.test('requires portal auth', async () => {
    const res = await getToken();
    assert.equal(res.status, 401);
    assert.equal(res.json.token, undefined);
  });

  await t.test('returns 503 JSON when the service account is missing', async () => {
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const res = await getToken('robin', 'robin-pass');
    assert.equal(res.status, 503);
    assert.equal(res.json.error, 'Market Price Analyzer sign-in is not configured.');
    assert.equal(res.json.token, undefined);
  });

  await t.test('returns 503 JSON when the service account JSON is invalid', async () => {
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '{not-json';
    const res = await getToken('robin', 'robin-pass');
    assert.equal(res.status, 503);
    assert.equal(res.json.token, undefined);
    assert.match(res.json.error, /not configured/);
  });

  await t.test('mints a custom token for the signed-in portal user', async () => {
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = serviceJson;
    const mapped = await getToken('michael', 'michael-pass');
    assert.equal(mapped.status, 200);
    assert.equal(mapped.cache, 'no-store');
    assert.equal(mapped.json.uid, 'portal_user-michael');
    assert.equal(mapped.json.identityEmail, 'michael@thedealteam.co');
    const mappedClaims = payloadOf(mapped.json.token);
    assert.equal(mappedClaims.aud, FIREBASE_AUDIENCE);
    assert.equal(mappedClaims.claims.portalUser, true);
    assert.equal(mappedClaims.claims.portalUserId, 'user-michael');
    assert.equal(mappedClaims.claims.username, 'michael');
    assert.equal(mappedClaims.claims.role, 'admin');
    assert.equal(mappedClaims.claims.email, 'michael@thedealteam.co');
    assert.equal(mappedClaims.claims.displayName, 'Michael');
    const [h, p, s] = mapped.json.token.split('.');
    assert.equal(
      crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')),
      true,
    );

    const fallback = await getToken('robin', 'robin-pass');
    assert.equal(fallback.status, 200);
    assert.equal(fallback.json.identityEmail, 'robin@petersonacquisitions.com');
    assert.equal(payloadOf(fallback.json.token).claims.email, 'robin@petersonacquisitions.com');
    assert.equal(payloadOf(fallback.json.token).claims.role, 'advisor');
    assert.equal(fallback.json.uid, 'portal_user-robin');
  });
});
