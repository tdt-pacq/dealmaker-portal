/**
 * users.js — Advisor account management
 *
 * GET    /api/users            → admin: list all users
 * POST   /api/users            → admin: create user
 * PATCH  /api/users/:id        → admin: update display_name, role, active, email
 *                                self: update email only (analyzer deal ownership)
 * PATCH  /api/users/:id/password → self or admin: change password
 * DELETE /api/users/:id        → admin: permanently remove user
 */

const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../database');
const { requireAdmin } = require('../auth');

const router = express.Router();

const USER_LIST_COLUMNS = 'id, username, display_name, role, active, email, created_at';
const USER_SELF_COLUMNS = 'id, username, display_name, role, active, email';

function parseEmail(value) {
  if (value == null) return { email: null };
  if (typeof value !== 'string') return { error: 'email must be a string' };
  const email = value.trim();
  if (!email) return { email: null };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: 'email must be a valid email address' };
  }
  return { email };
}

function emailTaken(email, exceptId) {
  if (!email) return false;
  const row = getDb()
    .prepare('SELECT id FROM users WHERE email IS NOT NULL AND lower(email) = lower(?) AND id != ?')
    .get(email, exceptId || '');
  return !!row;
}

function isEmailConstraint(err) {
  const message = String(err && err.message || '');
  return err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || message.includes('idx_users_email');
}

// All /api/users routes already pass through basicAuth in index.js.
// Admin-only endpoints also go through requireAdmin.

// GET /api/users/me — current user info (any authenticated user)
// MUST be before /:id route to avoid "me" being treated as an id
router.get('/me', (req, res) => {
  const user = getDb()
    .prepare(`SELECT ${USER_SELF_COLUMNS} FROM users WHERE id = ?`)
    .get(req.user.id);
  res.json(user);
});

// GET /api/users — list all users (admin only)
router.get('/', requireAdmin, (req, res) => {
  const users = getDb()
    .prepare(`SELECT ${USER_LIST_COLUMNS} FROM users ORDER BY created_at ASC`)
    .all();
  res.json(users);
});

// POST /api/users — create a new advisor (admin only)
router.post('/', requireAdmin, (req, res) => {
  const { username, display_name, password, role = 'advisor' } = req.body;
  if (!username || !display_name || !password) {
    return res.status(400).json({ error: 'username, display_name, and password are required' });
  }
  const parsedEmail = 'email' in req.body ? parseEmail(req.body.email) : { email: null };
  if (parsedEmail.error) return res.status(400).json({ error: parsedEmail.error });
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }
  if (password.toLowerCase() === username.toLowerCase()) {
    return res.status(400).json({ error: 'Password cannot be the same as the username' });
  }
  if (!['admin', 'advisor'].includes(role)) {
    return res.status(400).json({ error: 'role must be admin or advisor' });
  }

  const existing = getDb().prepare('SELECT id FROM users WHERE username = ?').get(username.toLowerCase());
  if (existing) return res.status(409).json({ error: 'Username already exists' });
  if (emailTaken(parsedEmail.email)) {
    return res.status(409).json({ error: 'Email is already used by another account' });
  }

  const id = uuidv4();
  const hash = bcrypt.hashSync(password, 10);
  const now = new Date().toISOString();
  try {
    getDb().prepare(`
      INSERT INTO users (id, username, display_name, password_hash, role, active, email, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, username.toLowerCase(), display_name, hash, role, parsedEmail.email, now);
  } catch (err) {
    if (isEmailConstraint(err)) {
      return res.status(409).json({ error: 'Email is already used by another account' });
    }
    throw err;
  }

  const user = getDb().prepare(`SELECT ${USER_LIST_COLUMNS} FROM users WHERE id = ?`).get(id);
  res.status(201).json(user);
});

// PATCH /api/users/:id — admin updates profile fields; a broker may set their own email
// so analyzer deals saved under that address stay theirs.
router.patch('/:id', (req, res) => {
  const isSelf = req.user.id === req.params.id;
  const isAdmin = req.user.role === 'admin';
  if (!isAdmin && !isSelf) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  if (!isAdmin && Object.keys(req.body).some((key) => key !== 'email')) {
    return res.status(403).json({ error: 'Admin access required' });
  }

  const user = getDb().prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const allowed = isAdmin ? ['display_name', 'role', 'active', 'email'] : ['email'];
  const updates = [];
  const params = [];
  for (const key of allowed) {
    if (!(key in req.body)) continue;
    if (key === 'role' && !['admin', 'advisor'].includes(req.body[key])) {
      return res.status(400).json({ error: 'role must be admin or advisor' });
    }
    if (key === 'email') {
      const parsed = parseEmail(req.body.email);
      if (parsed.error) return res.status(400).json({ error: parsed.error });
      if (emailTaken(parsed.email, req.params.id)) {
        return res.status(409).json({ error: 'Email is already used by another account' });
      }
      updates.push('email = ?');
      params.push(parsed.email);
      continue;
    }
    updates.push(`${key} = ?`);
    params.push(req.body[key]);
  }
  if (!updates.length) return res.status(400).json({ error: 'No valid fields to update' });
  params.push(req.params.id);
  try {
    getDb().prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  } catch (err) {
    if (isEmailConstraint(err)) {
      return res.status(409).json({ error: 'Email is already used by another account' });
    }
    throw err;
  }

  const updated = getDb().prepare(`SELECT ${USER_LIST_COLUMNS} FROM users WHERE id = ?`).get(req.params.id);
  res.json(updated);
});

// PATCH /api/users/:id/password — change password (self or admin)
router.patch('/:id/password', (req, res) => {
  const isSelf = req.user.id === req.params.id;
  const isAdmin = req.user.role === 'admin';
  if (!isSelf && !isAdmin) {
    return res.status(403).json({ error: 'You can only change your own password' });
  }

  const { password } = req.body;
  if (!password || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  const user = getDb().prepare('SELECT id, username FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  if (password.toLowerCase() === user.username.toLowerCase()) {
    return res.status(400).json({ error: 'Password cannot be the same as your username' });
  }

  const hash = bcrypt.hashSync(password, 10);
  getDb().prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.params.id);
  res.json({ success: true });
});

// DELETE /api/users/:id — remove user (admin only; can't delete yourself)
router.delete('/:id', requireAdmin, (req, res) => {
  if (req.user.id === req.params.id) {
    return res.status(400).json({ error: 'Cannot delete your own account' });
  }
  const user = getDb().prepare('SELECT id FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  getDb().prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
