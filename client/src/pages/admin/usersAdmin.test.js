import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalIdentityEmail } from '../../../../shared/analyzerIdentity.cjs';
import {
  ADMIN_SECTION,
  PORTAL_LOGIN_URL,
  canDeleteUser,
  copyTextToClipboard,
  createPayload,
  editPayload,
  emailPresentation,
  inviteDetailsMessage,
  isAdminUser,
  portalSectionsFor,
  serverFieldErrors,
  submitDeleteUser,
  submitNewUser,
  submitPasswordReset,
  submitUserEdit,
  validateCreateForm,
  validateEditForm,
  validatePassword,
} from './usersAdmin.js';

const baseNav = [
  { id: 'sellers', label: 'Sellers', items: [{ id: 'marketing', label: 'Deal Marketing', basePath: '/marketing' }] },
];

const admin = { id: 'user-michael', username: 'michael', role: 'admin', display_name: 'Michael' };
const advisor = { id: 'user-robin', username: 'robin', role: 'advisor', display_name: 'Robin' };

test('Users nav is admin-only', () => {
  assert.equal(isAdminUser(admin), true);
  assert.equal(isAdminUser(advisor), false);
  assert.equal(isAdminUser(null), false);

  assert.equal(portalSectionsFor(advisor, baseNav), baseNav);
  assert.equal(portalSectionsFor(null, baseNav), baseNav);
  assert.equal(portalSectionsFor({ role: 'Advisor' }, baseNav), baseNav);

  const sections = portalSectionsFor(admin, baseNav);
  assert.notEqual(sections, baseNav);
  assert.equal(sections.length, 2);
  assert.deepEqual(sections[1], ADMIN_SECTION);
  assert.equal(sections[1].items[0].label, 'Users');
  assert.equal(sections[1].items[0].basePath, '/users');
  assert.equal(baseNav.length, 1);
});

test('email cell shows a stored address or the analyzer fallback note', () => {
  const stored = emailPresentation({ username: 'robin', email: ' Robin@TheDealTeam.co ' });
  assert.equal(stored.kind, 'stored');
  assert.equal(stored.email, 'Robin@TheDealTeam.co');
  assert.equal(stored.fallback, '');

  const unset = emailPresentation({ username: 'Michael', email: null });
  assert.equal(unset.kind, 'unset');
  assert.equal(unset.email, '');
  assert.equal(unset.fallback, 'michael@petersonacquisitions.com');
  assert.equal(unset.fallback, portalIdentityEmail({ username: 'Michael' }));

  const blank = emailPresentation({ username: 'lee', email: '   ' });
  assert.equal(blank.kind, 'unset');
  assert.equal(blank.fallback, 'lee@petersonacquisitions.com');

  const sanitized = emailPresentation({ username: 'Mary Ann!', email: '' });
  assert.equal(sanitized.fallback, portalIdentityEmail({ username: 'Mary Ann!' }));
  assert.equal(sanitized.fallback, 'maryann@petersonacquisitions.com');
});

test('create and password rules match the user API', () => {
  assert.equal(validatePassword('short', 'robin'), 'Password must be at least 8 characters');
  assert.equal(validatePassword('patricia', 'Patricia'), 'Password cannot be the same as the username');
  assert.equal(validatePassword('robin-pass', 'robin'), '');

  const missing = validateCreateForm({
    display_name: ' ',
    username: 'Patricia',
    email: 'not-an-email',
    role: 'advisor',
    password: 'patricia',
    confirm: 'nope',
  });
  assert.equal(missing.display_name, 'Display name is required');
  assert.equal(missing.username, undefined);
  assert.equal(missing.email, 'Enter a valid email address');
  assert.equal(missing.password, 'Password cannot be the same as the username');
  assert.equal(missing.confirm, 'Passwords do not match');
  assert.equal(validateCreateForm({
    display_name: 'Pat',
    username: ' ',
    email: '',
    role: 'advisor',
    password: 'temporary1',
    confirm: 'temporary1',
  }).username, 'Username is required');

  const payload = createPayload({
    display_name: '  Pat Advisor ',
    username: ' Pat ',
    email: '  ',
    role: 'advisor',
    password: 'temporary1',
  });
  assert.deepEqual(payload, {
    display_name: 'Pat Advisor',
    username: 'pat',
    password: 'temporary1',
    role: 'advisor',
  });
  assert.equal('email' in payload, false);
});

test('an admin cannot demote, deactivate, or delete their own account from the form', () => {
  const self = validateEditForm({
    display_name: 'Michael',
    email: '',
    role: 'advisor',
    active: false,
  }, { isSelf: true });
  assert.equal(self.role, 'You cannot change your own role');
  assert.equal(self.active, 'You cannot deactivate your own account');

  const other = validateEditForm({
    display_name: 'Robin',
    email: '',
    role: 'advisor',
    active: false,
  }, { isSelf: false });
  assert.equal(Object.keys(other).length, 0);

  assert.deepEqual(editPayload({
    display_name: 'Michael Moore',
    email: '',
    role: 'advisor',
    active: false,
  }, { isSelf: true }), {
    display_name: 'Michael Moore',
    email: '',
  });

  assert.equal(canDeleteUser(admin, admin), false);
  assert.equal(canDeleteUser(admin, advisor), true);
  assert.equal(canDeleteUser(advisor, admin), false);
});

test('user form submissions call the admin API and surface server errors', async () => {
  const calls = [];
  const api = {
    async createUser(body) {
      calls.push(['create', body]);
      const error = new Error('conflict');
      error.response = { data: { error: 'Username already exists' } };
      throw error;
    },
    async updateUser(id, body) {
      calls.push(['update', id, body]);
      return { data: { id, ...body, username: 'robin', active: body.active } };
    },
    async changePassword(id, password) {
      calls.push(['password', id, password]);
      return { data: { success: true } };
    },
    async deleteUser(id) {
      calls.push(['delete', id]);
      return { data: { success: true } };
    },
  };

  const invalid = await submitNewUser({
    display_name: 'Pat',
    username: 'pat',
    email: '',
    role: 'advisor',
    password: 'short',
    confirm: 'short',
  }, api);
  assert.equal(invalid.ok, false);
  assert.match(invalid.errors.password, /8 characters/);
  assert.equal(calls.length, 0);

  const conflict = await submitNewUser({
    display_name: 'Pat',
    username: 'Pat',
    email: 'pat@petersonacquisitions.com',
    role: 'advisor',
    password: 'temporary1',
    confirm: 'temporary1',
  }, api);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.errors.username, 'Username already exists');
  assert.deepEqual(calls[0][1], {
    display_name: 'Pat',
    username: 'pat',
    password: 'temporary1',
    role: 'advisor',
    email: 'pat@petersonacquisitions.com',
  });

  const saved = await submitUserEdit({
    display_name: 'Robin Lee',
    email: '',
    role: 'admin',
    active: false,
  }, advisor, admin, api);
  assert.equal(saved.ok, true);
  assert.deepEqual(calls[1], ['update', 'user-robin', {
    display_name: 'Robin Lee',
    email: '',
    role: 'admin',
    active: 0,
  }]);

  const locked = await submitUserEdit({
    display_name: 'Michael',
    email: 'michael@petersonacquisitions.com',
    role: 'advisor',
    active: false,
  }, admin, admin, api);
  assert.equal(locked.ok, false);
  assert.equal(calls.length, 2);

  const reset = await submitPasswordReset({
    password: 'temporary1',
    confirm: 'temporary1',
  }, advisor, api);
  assert.equal(reset.ok, true);
  assert.deepEqual(calls[2], ['password', 'user-robin', 'temporary1']);

  const serverPassword = await submitPasswordReset({
    password: 'temporary9',
    confirm: 'temporary9',
  }, advisor, {
    async changePassword() {
      const error = new Error('bad');
      error.response = { data: { error: 'Password cannot be the same as your username' } };
      throw error;
    },
  });
  assert.equal(serverPassword.ok, false);
  assert.equal(serverPassword.errors.password, 'Password cannot be the same as your username');

  const selfDelete = await submitDeleteUser(admin, admin, api);
  assert.equal(selfDelete.ok, false);
  assert.match(selfDelete.error, /own account/);
  assert.equal(calls.some((call) => call[0] === 'delete' && call[1] === 'user-michael'), false);

  const removed = await submitDeleteUser(advisor, admin, api);
  assert.equal(removed.ok, true);
  assert.deepEqual(calls[3], ['delete', 'user-robin']);

  assert.deepEqual(serverFieldErrors('Email is already used by another account'), {
    email: 'Email is already used by another account',
  });
});

test('invite and login copy include the portal URL, username, and password', () => {
  const invite = inviteDetailsMessage({
    kind: 'invite',
    displayName: 'Casey Broker',
    username: 'casey',
    password: 'temporary1',
  });
  assert.match(invite, /Casey Broker/);
  assert.match(invite, /Welcome to the Peterson Acquisitions Dealmaker Portal/);
  assert.equal(invite.includes(`Portal: ${PORTAL_LOGIN_URL}`), true);
  assert.equal(invite.includes('Username: casey'), true);
  assert.equal(invite.includes('Temporary password: temporary1'), true);

  const login = inviteDetailsMessage({
    kind: 'login',
    displayName: 'Robin',
    username: 'robin',
    password: 'reset-pass-9',
  });
  assert.match(login, /password has been reset/);
  assert.equal(login.includes(`Portal: ${PORTAL_LOGIN_URL}`), true);
  assert.equal(login.includes('Username: robin'), true);
  assert.equal(login.includes('Password: reset-pass-9'), true);
  assert.equal(PORTAL_LOGIN_URL, 'https://portal.petersonacquisitions.com');
});

test('clipboard copy uses navigator.clipboard and falls back to execCommand', async () => {
  const writes = [];
  const viaClipboard = await copyTextToClipboard('invite text', {
    navigator: {
      clipboard: {
        async writeText(value) { writes.push(value); },
      },
    },
  });
  assert.equal(viaClipboard, true);
  assert.deepEqual(writes, ['invite text']);

  const commands = [];
  const appended = [];
  const fallbackDoc = {
    body: {
      appendChild(node) { appended.push(node); },
      removeChild(node) {
        const index = appended.indexOf(node);
        if (index >= 0) appended.splice(index, 1);
      },
    },
    createElement() {
      return {
        value: '',
        style: {},
        setAttribute() {},
        focus() {},
        select() {},
        setSelectionRange() {},
      };
    },
    execCommand(command) {
      commands.push(command);
      return true;
    },
  };
  const viaFallback = await copyTextToClipboard('fallback text', {
    navigator: {
      clipboard: {
        async writeText() { throw new Error('blocked'); },
      },
    },
    document: fallbackDoc,
  });
  assert.equal(viaFallback, true);
  assert.deepEqual(commands, ['copy']);
  assert.equal(appended.length, 0);

  const unavailable = await copyTextToClipboard('no clipboard', { navigator: {}, document: null });
  assert.equal(unavailable, false);
});
