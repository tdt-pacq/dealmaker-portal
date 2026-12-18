import React, { useEffect, useState } from 'react';
import { changePassword, createUser, deleteUser, fetchUsers, setAuth, updateUser } from '../../api';
import {
  EMPTY_CREATE_FORM,
  PORTAL_LOGIN_URL,
  canDeleteUser,
  analyzerFallbackEmail,
  copyTextToClipboard,
  emailPresentation,
  inviteDetailsMessage,
  isActiveAccount,
  isAdminUser,
  roleLabel,
  statusLabel,
  submitDeleteUser,
  submitNewUser,
  submitPasswordReset,
  submitUserEdit,
} from './usersAdmin';

export { EMPTY_CREATE_FORM };

function FieldError({ children }) {
  if (!children) return null;
  return <p className="users-field-error" role="alert">{children}</p>;
}

function EmailCell({ user }) {
  const presentation = emailPresentation(user);
  if (presentation.kind === 'stored') {
    return <span className="users-email">{presentation.email}</span>;
  }
  return (
    <span className="users-email">
      <span className="users-email-blank">No email on file</span>
      {presentation.fallback ? (
        <span className="users-email-note">Uses {presentation.fallback}</span>
      ) : null}
    </span>
  );
}

export function UsersAccessNotice({ userLoaded, currentUser }) {
  if (!userLoaded) {
    return (
      <div className="page-content">
        <div className="card">
          <div className="card-body" style={{ textAlign: 'center', color: '#57534e' }}>
            <div className="spinner spinner-dark" style={{ width: 24, height: 24, borderWidth: 3, display: 'inline-block' }} />
            <div style={{ marginTop: 10 }}>Checking access…</div>
          </div>
        </div>
      </div>
    );
  }
  if (isAdminUser(currentUser)) return null;
  return (
    <div className="page-content">
      <div className="page-header">
        <div>
          <div className="page-title">Users</div>
          <div className="page-subtitle">Broker accounts</div>
        </div>
      </div>
      <div className="card" data-testid="users-access-denied">
        <div className="card-body">
          <div className="empty-state" style={{ padding: 'var(--space-8) var(--pad-card)' }}>
            <div className="empty-state-title">Admin access required</div>
            <p>Only an admin can add, edit, or remove broker accounts. Ask an admin if you need an account changed.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function UserTable({ users, currentUser, onEdit, onResetPassword, onDelete }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Display name</th>
            <th scope="col">Username</th>
            <th scope="col">Email</th>
            <th scope="col">Role</th>
            <th scope="col">Status</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => {
            const self = currentUser?.id === user.id;
            const active = isActiveAccount(user);
            return (
              <tr key={user.id} data-testid={`user-row-${user.username}`}>
                <td>
                  <span className="users-name">{user.display_name}</span>
                  {self ? <span className="badge badge-active users-you">You</span> : null}
                </td>
                <td>{user.username}</td>
                <td><EmailCell user={user} /></td>
                <td>
                  <span className={`badge ${user.role === 'admin' ? 'badge-active' : 'badge-draft'}`}>
                    {roleLabel(user.role)}
                  </span>
                </td>
                <td>
                  <span className={`badge ${active ? 'badge-active' : 'badge-withdrawn'}`}>
                    {statusLabel(user)}
                  </span>
                </td>
                <td>
                  <div className="users-actions">
                    <button type="button" className="btn-ghost users-action" onClick={() => onEdit(user)}>
                      Edit
                    </button>
                    <button type="button" className="btn-ghost users-action" onClick={() => onResetPassword(user)}>
                      Reset password
                    </button>
                    {canDeleteUser(currentUser, user) ? (
                      <button
                        type="button"
                        className="btn-danger users-action"
                        aria-label={`Remove ${user.display_name}`}
                        onClick={() => onDelete(user)}
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function InviteConfirmation({ confirmation, onDone }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const kind = confirmation?.kind === 'login' ? 'login' : 'invite';
  const displayName = confirmation?.displayName || 'this user';
  const username = confirmation?.username || '';
  const password = confirmation?.password || '';
  const copyLabel = kind === 'login' ? 'Copy login details' : 'Copy invite details';
  const title = kind === 'login' ? 'Password updated' : 'User created';
  const lead = kind === 'login'
    ? `Share these login details with ${displayName}. The password is shown only once.`
    : `${displayName} can now sign in. The password is shown only once.`;

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopy = async () => {
    setCopyError('');
    const ok = await copyTextToClipboard(inviteDetailsMessage({
      kind,
      displayName: confirmation?.displayName,
      username,
      password,
    }));
    if (!ok) {
      setCopyError('Could not copy automatically. Select the details above and copy them.');
      return;
    }
    setCopied(true);
  };

  return (
    <div className="users-invite" data-testid="users-invite-confirmation">
      <div className="modal-title" id="users-modal-title">{title}</div>
      <p className="users-modal-lead">{lead}</p>
      <div className="users-invite-summary">
        <div className="kv-row">
          <span className="users-invite-label">Portal URL</span>
          <span className="users-invite-value">{PORTAL_LOGIN_URL}</span>
        </div>
        <div className="kv-row">
          <span className="users-invite-label">Username</span>
          <span className="users-invite-value">{username}</span>
        </div>
        <div className="kv-row">
          <span className="users-invite-label">Password</span>
          <span className="users-invite-value users-invite-password">{password}</span>
        </div>
      </div>
      {copyError ? <p className="users-field-error" role="alert">{copyError}</p> : null}
      <div className="users-form-actions users-invite-actions">
        <button type="button" className="btn-ghost" onClick={onDone}>Done</button>
        <button
          type="button"
          className="btn-primary users-invite-copy"
          onClick={handleCopy}
        >
          {copied ? 'Copied!' : copyLabel}
        </button>
      </div>
    </div>
  );
}

export function UserAccountModal({
  mode,
  user,
  isSelf,
  form = EMPTY_CREATE_FORM,
  errors = {},
  saving,
  confirmation,
  onChange,
  onClose,
  onSubmit,
}) {
  const confirming = !!confirmation;
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const title = mode === 'create'
    ? 'Add user'
    : mode === 'edit'
      ? `Edit ${user?.display_name || 'user'}`
      : mode === 'password'
        ? `Reset password for ${user?.display_name || 'user'}`
        : `Remove ${user?.display_name || 'user'}?`;

  const fallbackEmail = analyzerFallbackEmail(mode === 'edit' ? user?.username : form.username)
    || 'username@petersonacquisitions.com';

  const lead = mode === 'create'
    ? 'Create a broker sign-in. Password must be at least 8 characters and cannot match the username.'
    : mode === 'edit'
      ? 'Usernames stay the same. Clear the email field to remove a saved address.'
      : mode === 'password'
        ? 'Set a temporary password of at least 8 characters. It cannot match the username.'
        : `${user?.display_name || 'This person'} (${user?.username || 'username'}) will no longer be able to sign in. This cannot be undone.`;

  return (
    <div className="modal-overlay" onClick={() => { if (!saving && !confirming) onClose(); }}>
      <div
        className="modal users-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="users-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        {confirming ? (
          <InviteConfirmation confirmation={confirmation} onDone={onClose} />
        ) : (
          <>
        <div className="modal-title" id="users-modal-title">{title}</div>
        <p className="users-modal-lead">{lead}</p>
        {errors.form || errors.error ? (
          <div className="alert alert-error" role="alert">{errors.form || errors.error}</div>
        ) : null}

        {mode === 'delete' ? (
          <div className="users-form-actions">
            <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="button" className="btn-danger" onClick={onSubmit} disabled={saving}>
              {saving ? 'Removing…' : 'Remove user'}
            </button>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            {mode === 'edit' ? (
              <div className="field-group">
                <label htmlFor="user-username">Username</label>
                <div id="user-username" className="users-readonly">{user?.username}</div>
              </div>
            ) : null}

            {mode !== 'password' ? (
              <div className="field-group">
                <label htmlFor="user-display-name">Display name</label>
                <input
                  id="user-display-name"
                  type="text"
                  value={form.display_name}
                  onChange={(event) => onChange('display_name', event.target.value)}
                  autoComplete="name"
                  autoFocus={mode === 'create' || mode === 'edit'}
                  aria-invalid={errors.display_name ? 'true' : undefined}
                />
                <FieldError>{errors.display_name}</FieldError>
              </div>
            ) : null}

            {mode === 'create' ? (
              <div className="field-group">
                <label htmlFor="user-username">Username</label>
                <input
                  id="user-username"
                  type="text"
                  value={form.username}
                  onChange={(event) => onChange('username', event.target.value)}
                  autoComplete="off"
                  aria-invalid={errors.username ? 'true' : undefined}
                />
                <FieldError>{errors.username}</FieldError>
              </div>
            ) : null}

            {mode !== 'password' ? (
              <div className="field-group">
                <label htmlFor="user-email">Email <span style={{ textTransform: 'none', letterSpacing: 0 }}>(optional)</span></label>
                <input
                  id="user-email"
                  type="email"
                  value={form.email}
                  onChange={(event) => onChange('email', event.target.value)}
                  autoComplete="off"
                  placeholder="name@petersonacquisitions.com"
                  aria-invalid={errors.email ? 'true' : undefined}
                />
                <p className="users-field-hint">Leave blank to use {fallbackEmail} for analyzer sign-in.</p>
                <FieldError>{errors.email}</FieldError>
              </div>
            ) : null}

            {mode === 'edit' ? (
              <>
                <div className="field-group">
                  <label htmlFor="user-role">Role</label>
                  <select
                    id="user-role"
                    value={form.role}
                    disabled={isSelf || saving}
                    onChange={(event) => onChange('role', event.target.value)}
                  >
                    <option value="advisor">Advisor</option>
                    <option value="admin">Admin</option>
                  </select>
                  {isSelf ? <p className="users-field-hint">You cannot change your own role.</p> : null}
                  <FieldError>{errors.role}</FieldError>
                </div>
                <div className="field-group">
                  <label htmlFor="user-status">Status</label>
                  <select
                    id="user-status"
                    value={form.active ? 'active' : 'inactive'}
                    disabled={isSelf || saving}
                    onChange={(event) => onChange('active', event.target.value === 'active')}
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                  {isSelf ? <p className="users-field-hint">You cannot deactivate your own account.</p> : null}
                  <FieldError>{errors.active}</FieldError>
                </div>
              </>
            ) : null}

            {mode === 'create' ? (
              <div className="field-group">
                <label htmlFor="user-role">Role</label>
                <select
                  id="user-role"
                  value={form.role}
                  onChange={(event) => onChange('role', event.target.value)}
                >
                  <option value="advisor">Advisor</option>
                  <option value="admin">Admin</option>
                </select>
                <FieldError>{errors.role}</FieldError>
              </div>
            ) : null}

            {mode === 'create' || mode === 'password' ? (
              <>
                <div className="field-group">
                  <label htmlFor="user-password">{mode === 'password' ? 'New password' : 'Password'}</label>
                  <input
                    id="user-password"
                    type="password"
                    value={form.password}
                    onChange={(event) => onChange('password', event.target.value)}
                    autoComplete="new-password"
                    autoFocus={mode === 'password'}
                    aria-invalid={errors.password ? 'true' : undefined}
                  />
                  <p className="users-field-hint">At least 8 characters. Cannot match the username.</p>
                  <FieldError>{errors.password}</FieldError>
                </div>
                <div className="field-group">
                  <label htmlFor="user-confirm">Confirm password</label>
                  <input
                    id="user-confirm"
                    type="password"
                    value={form.confirm}
                    onChange={(event) => onChange('confirm', event.target.value)}
                    autoComplete="new-password"
                    aria-invalid={errors.confirm ? 'true' : undefined}
                  />
                  <FieldError>{errors.confirm}</FieldError>
                </div>
              </>
            ) : null}

            <div className="users-form-actions">
              <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? 'Saving…' : mode === 'password' ? 'Update password' : mode === 'edit' ? 'Save changes' : 'Add user'}
              </button>
            </div>
          </form>
        )}
          </>
        )}
      </div>
    </div>
  );
}

function editFormFrom(user) {
  return {
    display_name: user.display_name || '',
    email: user.email || '',
    role: user.role === 'admin' ? 'admin' : 'advisor',
    active: isActiveAccount(user),
    password: '',
    confirm: '',
    username: user.username || '',
  };
}

export default function UsersPage({ currentUser, userLoaded = false }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_CREATE_FORM);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const allowed = userLoaded && isAdminUser(currentUser);

  useEffect(() => {
    if (!allowed) return undefined;
    let cancelled = false;
    fetchUsers()
      .then((res) => {
        if (cancelled) return;
        setUsers(Array.isArray(res.data) ? res.data : []);
        setLoadError('');
      })
      .catch((err) => {
        if (cancelled) return;
        const message = err?.response?.data?.error;
        setLoadError(typeof message === 'string' && message ? message : 'Could not load users');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [allowed, reloadKey]);

  if (!userLoaded || !isAdminUser(currentUser)) {
    return <UsersAccessNotice userLoaded={userLoaded} currentUser={currentUser} />;
  }

  const closeModal = () => {
    if (saving) return;
    if (modal?.type === 'created') {
      finish(`Added ${modal.confirmation?.displayName || modal.user?.display_name || 'user'}.`);
      return;
    }
    if (modal?.type === 'password-done') {
      finish(`Password updated for ${modal.confirmation?.displayName || modal.user?.display_name || 'user'}.`);
      return;
    }
    setModal(null);
    setFieldErrors({});
  };

  const openCreate = () => {
    setNotice('');
    setFieldErrors({});
    setForm(EMPTY_CREATE_FORM);
    setModal({ type: 'create' });
  };

  const openEdit = (user) => {
    setNotice('');
    setFieldErrors({});
    setForm(editFormFrom(user));
    setModal({ type: 'edit', user });
  };

  const openPassword = (user) => {
    setNotice('');
    setFieldErrors({});
    setForm({ ...EMPTY_CREATE_FORM, username: user.username });
    setModal({ type: 'password', user });
  };

  const openDelete = (user) => {
    if (!canDeleteUser(currentUser, user)) return;
    setNotice('');
    setFieldErrors({});
    setModal({ type: 'delete', user });
  };

  const onChange = (name, value) => {
    setForm((prev) => ({ ...prev, [name]: value }));
    setFieldErrors((prev) => ({ ...prev, [name]: '', form: '', error: '' }));
  };

  const finish = (message) => {
    setModal(null);
    setFieldErrors({});
    setNotice(message);
    setReloadKey((key) => key + 1);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!modal || saving) return;
    setSaving(true);
    try {
      if (modal.type === 'create') {
        const result = await submitNewUser(form, { createUser });
        if (!result.ok) {
          setFieldErrors(result.errors);
          return;
        }
        const displayName = result.user?.display_name || String(form.display_name || '').trim();
        const username = result.user?.username || String(form.username || '').trim().toLowerCase();
        if (result.user) {
          setUsers((prev) => (prev.some((row) => row.id === result.user.id) ? prev : [...prev, result.user]));
        }
        setFieldErrors({});
        setModal({
          type: 'created',
          user: result.user || { display_name: displayName, username },
          confirmation: {
            kind: 'invite',
            displayName,
            username,
            password: form.password,
          },
        });
        setReloadKey((key) => key + 1);
        return;
      }
      if (modal.type === 'edit') {
        const result = await submitUserEdit(form, modal.user, currentUser, { updateUser });
        if (!result.ok) {
          setFieldErrors(result.errors);
          return;
        }
        finish(`Saved changes for ${result.user?.display_name || modal.user.display_name}.`);
        return;
      }
      if (modal.type === 'password') {
        const result = await submitPasswordReset(form, modal.user, { changePassword });
        if (!result.ok) {
          setFieldErrors(result.errors);
          return;
        }
        // Resetting your own password must refresh the Basic Auth header or the next call 401s.
        if (currentUser?.id === modal.user.id) setAuth(modal.user.username, form.password);
        setFieldErrors({});
        setModal({
          type: 'password-done',
          user: modal.user,
          confirmation: {
            kind: 'login',
            displayName: modal.user.display_name,
            username: modal.user.username,
            password: form.password,
          },
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!modal || modal.type !== 'delete' || saving) return;
    setSaving(true);
    try {
      const result = await submitDeleteUser(modal.user, currentUser, { deleteUser });
      if (!result.ok) {
        setFieldErrors({ error: result.error });
        return;
      }
      finish(`Removed ${modal.user.display_name}.`);
    } finally {
      setSaving(false);
    }
  };

  const countLabel = loading ? 'Loading broker accounts…' : `${users.length} broker account${users.length === 1 ? '' : 's'}`;

  return (
    <div className="page-content users-page">
      <div className="page-header">
        <div>
          <div className="page-title">Users</div>
          <div className="page-subtitle">{countLabel}</div>
        </div>
        <div className="page-header-actions">
          <button type="button" className="btn-primary btn-lg" onClick={openCreate}>+ Add user</button>
        </div>
      </div>

      {notice ? <div className="alert alert-success" role="status">{notice}</div> : null}

      <div className="card">
        <div className="card-header">
          <span className="card-title">Broker accounts</span>
        </div>
        {loading ? (
          <div className="card-body" style={{ textAlign: 'center', color: '#57534e' }}>
            <div className="spinner spinner-dark" style={{ width: 24, height: 24, borderWidth: 3, display: 'inline-block' }} />
            <div style={{ marginTop: 10 }}>Loading users…</div>
          </div>
        ) : loadError ? (
          <div className="card-body">
            <div className="alert alert-error" role="alert">{loadError}</div>
            <button type="button" className="btn-ghost users-action" onClick={() => setReloadKey((key) => key + 1)}>
              Try again
            </button>
          </div>
        ) : users.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-title">No broker accounts</div>
            <p>Add the first advisor so they can sign in to the portal.</p>
          </div>
        ) : (
          <UserTable
            users={users}
            currentUser={currentUser}
            onEdit={openEdit}
            onResetPassword={openPassword}
            onDelete={openDelete}
          />
        )}
      </div>

      {modal ? (
        <UserAccountModal
          mode={modal.type}
          user={modal.user}
          isSelf={modal.user?.id === currentUser?.id}
          form={form}
          errors={fieldErrors}
          saving={saving}
          confirmation={modal.confirmation}
          onChange={onChange}
          onClose={closeModal}
          onSubmit={modal.type === 'delete' ? handleDelete : handleSubmit}
        />
      ) : null}
    </div>
  );
}
