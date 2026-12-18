// Same fallback as shared/analyzerIdentity.cjs. Kept here so the Users screen
// can render it without a CJS import that Vite does not re-export by name.
const PORTAL_IDENTITY_DOMAIN = 'petersonacquisitions.com';

export function analyzerFallbackEmail(username) {
  const name = typeof username === 'string' ? username.trim().toLowerCase() : '';
  if (!name) return '';
  const local = name.replace(/[^a-z0-9._+-]/g, '');
  if (!local) return '';
  return `${local}@${PORTAL_IDENTITY_DOMAIN}`;
}

export const USERS_PATH = '/users';

export const PORTAL_LOGIN_URL = 'https://portal.petersonacquisitions.com';

/**
 * Ready-to-paste welcome or login message for a newly created or reset account.
 * kind is "invite" after Add User and "login" after Reset Password.
 */
export function inviteDetailsMessage({ kind, displayName, username, password } = {}) {
  const name = String(displayName || '').trim();
  const user = String(username || '').trim();
  const pass = String(password ?? '');
  const greeting = name ? `Hi ${name},` : 'Hi,';
  if (kind === 'login') {
    return [
      greeting,
      '',
      'Your Dealmaker Portal password has been reset. Sign in with these details:',
      '',
      `Portal: ${PORTAL_LOGIN_URL}`,
      `Username: ${user}`,
      `Password: ${pass}`,
    ].join('\n');
  }
  return [
    greeting,
    '',
    'Welcome to the Peterson Acquisitions Dealmaker Portal. Sign in with these details:',
    '',
    `Portal: ${PORTAL_LOGIN_URL}`,
    `Username: ${user}`,
    `Temporary password: ${pass}`,
  ].join('\n');
}

/**
 * Copy text to the clipboard. Uses navigator.clipboard when available, then a
 * hidden textarea + execCommand fallback for older or permission-blocked browsers.
 */
export async function copyTextToClipboard(text, env = globalThis) {
  const value = String(text ?? '');
  const clipboard = env?.navigator?.clipboard;
  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to the textarea copy path.
    }
  }

  const doc = env?.document;
  if (!doc?.body || typeof doc.createElement !== 'function') return false;

  const el = doc.createElement('textarea');
  el.value = value;
  el.setAttribute('readonly', '');
  el.setAttribute('aria-hidden', 'true');
  el.style.position = 'fixed';
  el.style.top = '0';
  el.style.left = '-9999px';
  doc.body.appendChild(el);
  el.focus();
  el.select();
  if (typeof el.setSelectionRange === 'function') {
    el.setSelectionRange(0, value.length);
  }

  let copied = false;
  try {
    copied = typeof doc.execCommand === 'function' ? !!doc.execCommand('copy') : false;
  } catch {
    copied = false;
  }
  doc.body.removeChild(el);
  return copied;
}

export const ADMIN_SECTION = {
  id: 'admin',
  label: 'Admin',
  items: [
    { id: 'users', label: 'Users', icon: '👥', basePath: USERS_PATH, live: true },
  ],
};

export const EMPTY_CREATE_FORM = {
  display_name: '',
  username: '',
  email: '',
  role: 'advisor',
  password: '',
  confirm: '',
};

export function isAdminUser(user) {
  return user?.role === 'admin';
}

/** Advisors keep the shared nav. Admins get a Users link under Admin. */
export function portalSectionsFor(user, sections) {
  if (!isAdminUser(user)) return sections;
  return [...sections, ADMIN_SECTION];
}

export function roleLabel(role) {
  return role === 'admin' ? 'Admin' : 'Advisor';
}

export function isActiveAccount(user) {
  return user?.active !== 0 && user?.active !== false;
}

export function statusLabel(user) {
  return isActiveAccount(user) ? 'Active' : 'Inactive';
}

/**
 * Stored email, or a clear note that analyzer sign-in falls back to
 * username@petersonacquisitions.com when the account has no email.
 */
export function emailPresentation(user) {
  const stored = typeof user?.email === 'string' ? user.email.trim() : '';
  if (stored) return { kind: 'stored', email: stored, fallback: '' };
  return {
    kind: 'unset',
    email: '',
    fallback: analyzerFallbackEmail(user?.username),
  };
}

export function validatePassword(password, username) {
  if (!password || password.length < 8) return 'Password must be at least 8 characters';
  if (username && password.toLowerCase() === String(username).trim().toLowerCase()) {
    return 'Password cannot be the same as the username';
  }
  return '';
}

export function validateEmail(value) {
  const email = String(value ?? '').trim();
  if (!email) return '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return 'Enter a valid email address';
  }
  return '';
}

function confirmError(password, confirm) {
  if (!password && !confirm) return '';
  if (password !== confirm) return 'Passwords do not match';
  return '';
}

export function validateCreateForm(form) {
  const errors = {};
  if (!String(form.display_name || '').trim()) errors.display_name = 'Display name is required';
  if (!String(form.username || '').trim()) errors.username = 'Username is required';
  const emailError = validateEmail(form.email);
  if (emailError) errors.email = emailError;
  if (!['admin', 'advisor'].includes(form.role || 'advisor')) {
    errors.role = 'Role must be Admin or Advisor';
  }
  const passwordError = validatePassword(form.password, form.username);
  if (passwordError) errors.password = passwordError;
  const confirm = confirmError(form.password, form.confirm);
  if (confirm) errors.confirm = confirm;
  return errors;
}

export function validateEditForm(form, { isSelf } = {}) {
  const errors = {};
  if (!String(form.display_name || '').trim()) errors.display_name = 'Display name is required';
  const emailError = validateEmail(form.email);
  if (emailError) errors.email = emailError;
  if (isSelf && form.role !== 'admin') errors.role = 'You cannot change your own role';
  if (isSelf && !form.active) errors.active = 'You cannot deactivate your own account';
  if (!isSelf && !['admin', 'advisor'].includes(form.role)) {
    errors.role = 'Role must be Admin or Advisor';
  }
  return errors;
}

export function validatePasswordForm(form, username) {
  const errors = {};
  const passwordError = validatePassword(form.password, username);
  if (passwordError) errors.password = passwordError;
  const confirm = confirmError(form.password, form.confirm);
  if (confirm) errors.confirm = confirm;
  return errors;
}

export function hasErrors(errors) {
  return !!errors && Object.values(errors).some(Boolean);
}

export function canDeleteUser(currentUser, target) {
  return isAdminUser(currentUser) && !!currentUser?.id && !!target?.id && currentUser.id !== target.id;
}

export function createPayload(form) {
  const email = String(form.email || '').trim();
  const body = {
    display_name: String(form.display_name || '').trim(),
    username: String(form.username || '').trim().toLowerCase(),
    password: form.password,
    role: form.role || 'advisor',
  };
  if (email) body.email = email;
  return body;
}

export function editPayload(form, { isSelf } = {}) {
  const payload = {
    display_name: String(form.display_name || '').trim(),
    email: String(form.email ?? '').trim(),
  };
  if (!isSelf) {
    payload.role = form.role;
    payload.active = form.active ? 1 : 0;
  }
  return payload;
}

export function apiError(err, fallback) {
  const message = err?.response?.data?.error;
  return typeof message === 'string' && message.trim() ? message : fallback;
}

export function serverFieldErrors(message) {
  const text = String(message || 'Something went wrong');
  if (/password/i.test(text)) return { password: text };
  if (/email/i.test(text)) return { email: text };
  if (/username/i.test(text)) return { username: text };
  if (/display name|display_name/i.test(text)) return { display_name: text };
  if (/\brole\b/i.test(text)) return { role: text };
  return { form: text };
}

export async function submitNewUser(form, api) {
  const errors = validateCreateForm(form);
  if (hasErrors(errors)) return { ok: false, errors };
  try {
    const res = await api.createUser(createPayload(form));
    return { ok: true, user: res.data, errors: {} };
  } catch (err) {
    return { ok: false, errors: serverFieldErrors(apiError(err, 'Could not create user')) };
  }
}

export async function submitUserEdit(form, user, currentUser, api) {
  const isSelf = currentUser?.id === user?.id;
  const errors = validateEditForm(form, { isSelf });
  if (hasErrors(errors)) return { ok: false, errors };
  try {
    const res = await api.updateUser(user.id, editPayload(form, { isSelf }));
    return { ok: true, user: res.data, errors: {} };
  } catch (err) {
    return { ok: false, errors: serverFieldErrors(apiError(err, 'Could not save user')) };
  }
}

export async function submitPasswordReset(form, user, api) {
  const errors = validatePasswordForm(form, user?.username);
  if (hasErrors(errors)) return { ok: false, errors };
  try {
    await api.changePassword(user.id, form.password);
    return { ok: true, errors: {} };
  } catch (err) {
    return { ok: false, errors: serverFieldErrors(apiError(err, 'Could not update password')) };
  }
}

export async function submitDeleteUser(user, currentUser, api) {
  if (!canDeleteUser(currentUser, user)) {
    return { ok: false, error: 'You cannot delete your own account' };
  }
  try {
    await api.deleteUser(user.id);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: apiError(err, 'Could not remove user') };
  }
}
