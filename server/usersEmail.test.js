const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');

const dbFile = path.join(os.tmpdir(), `pacq-users-email-${process.pid}.db`);
for (const suffix of ['', '-shm', '-wal']) {
  try { fs.unlinkSync(dbFile + suffix); } catch (_) { /* fresh file */ }
}
process.env.DB_PATH = dbFile;
process.env.NODE_ENV = 'test';

const legacy = new Database(dbFile);
legacy.exec(`
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'advisor',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )
`);
const robinHash = bcrypt.hashSync('robin-pass', 4);
legacy.prepare(`
  INSERT INTO users (id, username, display_name, password_hash, role, active, created_at)
  VALUES (?, ?, ?, ?, 'advisor', 1, ?)
`).run('user-robin', 'robin', 'Robin', robinHash, '2020-01-01T00:00:00.000Z');
legacy.close();

const { getDb } = require('./database');
const { basicAuth } = require('./auth');
const usersRouter = require('./routes/users');

function columns() {
  return getDb().prepare('PRAGMA table_info(users)').all().map((col) => col.name);
}

const server = express();
server.use(express.json());
server.use('/api', basicAuth);
server.use('/api/users', usersRouter);

let httpServer;
let port;

test('optional user email', { concurrency: 1 }, async (t) => {
  t.before(async () => {
    httpServer = await new Promise((resolve) => {
      const listening = server.listen(0, '127.0.0.1', () => resolve(listening));
    });
    port = httpServer.address().port;
  });
  t.after(async () => {
    if (httpServer) {
      await new Promise((resolve, reject) => httpServer.close((err) => (err ? reject(err) : resolve())));
    }
  });

  async function request(method, urlPath, { username, password, body } = {}) {
    const headers = {};
    if (username) headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  await t.test('adds email to an existing users table without dropping rows', () => {
    assert.ok(columns().includes('email'));
    const robin = getDb().prepare('SELECT username, email, display_name FROM users WHERE id = ?').get('user-robin');
    assert.equal(robin.username, 'robin');
    assert.equal(robin.display_name, 'Robin');
    assert.equal(robin.email, null);
  });

  await t.test('auth and /users/me expose email, and a broker can map their own address', async () => {
    const before = await request('GET', '/api/users/me', { username: 'robin', password: 'robin-pass' });
    assert.equal(before.status, 200);
    assert.equal(before.json.email, null);
    assert.equal(before.json.username, 'robin');

    const denied = await request('PATCH', '/api/users/user-robin', {
      username: 'robin',
      password: 'robin-pass',
      body: { display_name: 'Robin M' },
    });
    assert.equal(denied.status, 403);

    const mapped = await request('PATCH', '/api/users/user-robin', {
      username: 'robin',
      password: 'robin-pass',
      body: { email: '  Robin@TheDealTeam.co  ' },
    });
    assert.equal(mapped.status, 200);
    assert.equal(mapped.json.email, 'Robin@TheDealTeam.co');

    const me = await request('GET', '/api/users/me', { username: 'robin', password: 'robin-pass' });
    assert.equal(me.json.email, 'Robin@TheDealTeam.co');

    const invalid = await request('PATCH', '/api/users/user-robin', {
      username: 'robin',
      password: 'robin-pass',
      body: { email: 'not-an-email' },
    });
    assert.equal(invalid.status, 400);
  });

  await t.test('admin create and update keep email optional and unique', async () => {
    getDb().prepare(`
      INSERT INTO users (id, username, display_name, password_hash, role, active, email, created_at)
      VALUES (?, ?, ?, ?, 'admin', 1, NULL, ?)
    `).run('user-michael', 'michael', 'Michael', bcrypt.hashSync('michael-pass', 4), '2020-01-02T00:00:00.000Z');

    const created = await request('POST', '/api/users', {
      username: 'michael',
      password: 'michael-pass',
      body: {
        username: 'alisha',
        display_name: 'Alisha',
        password: 'alisha-pass',
        email: 'alisha@petersonacquisitions.com',
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.email, 'alisha@petersonacquisitions.com');
    assert.equal(created.json.password_hash, undefined);

    const omitted = await request('POST', '/api/users', {
      username: 'michael',
      password: 'michael-pass',
      body: { username: 'lee', display_name: 'Lee', password: 'lee-pass-1' },
    });
    assert.equal(omitted.status, 201);
    assert.equal(omitted.json.email, null);

    const clash = await request('POST', '/api/users', {
      username: 'michael',
      password: 'michael-pass',
      body: {
        username: 'lance',
        display_name: 'Lance',
        password: 'lance-pass',
        email: 'ALISHA@petersonacquisitions.com',
      },
    });
    assert.equal(clash.status, 409);

    const cleared = await request('PATCH', `/api/users/${created.json.id}`, {
      username: 'michael',
      password: 'michael-pass',
      body: { email: '' },
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.email, null);

    const list = await request('GET', '/api/users', { username: 'michael', password: 'michael-pass' });
    assert.equal(list.status, 200);
    assert.ok(list.json.every((user) => Object.prototype.hasOwnProperty.call(user, 'email')));
    assert.equal(list.json.find((user) => user.username === 'robin').email, 'Robin@TheDealTeam.co');
  });
});
