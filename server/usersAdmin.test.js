const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');

const dbFile = path.join(os.tmpdir(), `pacq-users-admin-${process.pid}.db`);
for (const suffix of ['', '-shm', '-wal']) {
  try { fs.unlinkSync(dbFile + suffix); } catch (_) { /* fresh file */ }
}
process.env.DB_PATH = dbFile;
process.env.NODE_ENV = 'test';

const { getDb } = require('./database');
const { basicAuth } = require('./auth');
const usersRouter = require('./routes/users');

function insertUser({ id, username, displayName, password, role, active = 1, email = null }) {
  getDb().prepare(`
    INSERT INTO users (id, username, display_name, password_hash, role, active, email, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    username,
    displayName,
    bcrypt.hashSync(password, 4),
    role,
    active,
    email,
    '2020-01-01T00:00:00.000Z'
  );
}

const server = express();
server.use(express.json());
server.use('/api', basicAuth);
server.use('/api/users', usersRouter);

let httpServer;
let port;

test('admin user management', { concurrency: 1 }, async (t) => {
  t.before(async () => {
    insertUser({
      id: 'user-michael',
      username: 'michael',
      displayName: 'Michael',
      password: 'michael-pass',
      role: 'admin',
    });
    insertUser({
      id: 'user-robin',
      username: 'robin',
      displayName: 'Robin',
      password: 'robin-pass',
      role: 'advisor',
      email: 'robin@thedealteam.co',
    });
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
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  }

  await t.test('advisors cannot list, create, edit, or delete accounts', async () => {
    const list = await request('GET', '/api/users', { username: 'robin', password: 'robin-pass' });
    assert.equal(list.status, 403);

    const created = await request('POST', '/api/users', {
      username: 'robin',
      password: 'robin-pass',
      body: { username: 'pat', display_name: 'Pat', password: 'temporary1' },
    });
    assert.equal(created.status, 403);

    const edited = await request('PATCH', '/api/users/user-michael', {
      username: 'robin',
      password: 'robin-pass',
      body: { display_name: 'Nope' },
    });
    assert.equal(edited.status, 403);

    const removed = await request('DELETE', '/api/users/user-michael', {
      username: 'robin',
      password: 'robin-pass',
    });
    assert.equal(removed.status, 403);

    const password = await request('PATCH', '/api/users/user-michael/password', {
      username: 'robin',
      password: 'robin-pass',
      body: { password: 'temporary1' },
    });
    assert.equal(password.status, 403);
  });

  await t.test('admin create rejects a short password and a password that matches the username', async () => {
    const before = getDb().prepare('SELECT COUNT(*) AS n FROM users').get().n;
    const short = await request('POST', '/api/users', {
      username: 'michael',
      password: 'michael-pass',
      body: { username: 'pat', display_name: 'Pat', password: 'short', role: 'advisor' },
    });
    assert.equal(short.status, 400);
    assert.match(short.json.error, /8 characters/);

    const same = await request('POST', '/api/users', {
      username: 'michael',
      password: 'michael-pass',
      body: { username: 'Patricia', display_name: 'Patricia', password: 'patricia' },
    });
    assert.equal(same.status, 400);
    assert.match(same.json.error, /username/);
    assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM users').get().n, before);
  });

  await t.test('admin can create, update, reset a password, deactivate, and delete another user', async () => {
    const created = await request('POST', '/api/users', {
      username: 'michael',
      password: 'michael-pass',
      body: {
        username: 'Pat',
        display_name: 'Pat Advisor',
        password: 'temporary1',
        role: 'advisor',
        email: 'pat@petersonacquisitions.com',
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.username, 'pat');
    assert.equal(created.json.role, 'advisor');
    assert.equal(created.json.email, 'pat@petersonacquisitions.com');
    assert.equal(created.json.active, 1);
    assert.equal(created.json.password_hash, undefined);

    const signedIn = await request('GET', '/api/users/me', { username: 'pat', password: 'temporary1' });
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.json.display_name, 'Pat Advisor');

    const updated = await request('PATCH', `/api/users/${created.json.id}`, {
      username: 'michael',
      password: 'michael-pass',
      body: { display_name: 'Pat Moore', role: 'admin', active: 0, email: '' },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.display_name, 'Pat Moore');
    assert.equal(updated.json.role, 'admin');
    assert.equal(updated.json.active, 0);
    assert.equal(updated.json.email, null);

    const blocked = await request('GET', '/api/users/me', { username: 'pat', password: 'temporary1' });
    assert.equal(blocked.status, 401);

    const reactivated = await request('PATCH', `/api/users/${created.json.id}`, {
      username: 'michael',
      password: 'michael-pass',
      body: { active: 1, role: 'advisor' },
    });
    assert.equal(reactivated.status, 200);
    assert.equal(reactivated.json.active, 1);
    assert.equal(reactivated.json.role, 'advisor');

    const reset = await request('PATCH', `/api/users/${created.json.id}/password`, {
      username: 'michael',
      password: 'michael-pass',
      body: { password: 'temporary2' },
    });
    assert.equal(reset.status, 200);
    assert.equal(reset.json.success, true);
    const hash = getDb().prepare('SELECT password_hash FROM users WHERE id = ?').get(created.json.id).password_hash;
    assert.equal(bcrypt.compareSync('temporary2', hash), true);
    assert.equal(bcrypt.compareSync('temporary1', hash), false);

    const oldPassword = await request('GET', '/api/users/me', { username: 'pat', password: 'temporary1' });
    assert.equal(oldPassword.status, 401);
    const newPassword = await request('GET', '/api/users/me', { username: 'pat', password: 'temporary2' });
    assert.equal(newPassword.status, 200);

    const tooShort = await request('PATCH', `/api/users/${created.json.id}/password`, {
      username: 'michael',
      password: 'michael-pass',
      body: { password: 'pat' },
    });
    assert.equal(tooShort.status, 400);

    const selfDelete = await request('DELETE', '/api/users/user-michael', {
      username: 'michael',
      password: 'michael-pass',
    });
    assert.equal(selfDelete.status, 400);
    assert.match(selfDelete.json.error, /own account/);

    const removed = await request('DELETE', `/api/users/${created.json.id}`, {
      username: 'michael',
      password: 'michael-pass',
    });
    assert.equal(removed.status, 200);
    const list = await request('GET', '/api/users', { username: 'michael', password: 'michael-pass' });
    assert.equal(list.status, 200);
    assert.equal(list.json.some((user) => user.username === 'pat'), false);
    assert.equal(list.json.some((user) => user.username === 'michael'), true);
    assert.equal(list.json.every((user) => !('password_hash' in user)), true);
  });
});
