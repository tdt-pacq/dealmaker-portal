import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import Sidebar from '../../components/Sidebar';
import { EMPTY_CREATE_FORM, UserAccountModal, UserTable, UsersAccessNotice } from './UsersPage';

const admin = {
  id: 'user-michael',
  username: 'michael',
  display_name: 'Michael Moore',
  role: 'admin',
  active: 1,
  email: '',
};
const robin = {
  id: 'user-robin',
  username: 'robin',
  display_name: 'Robin',
  role: 'advisor',
  active: 0,
  email: 'robin@thedealteam.co',
};

function sidebarHtml(currentUser) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <Sidebar currentUser={currentUser} onToggle={() => {}} onSignOut={() => {}} />
    </MemoryRouter>
  );
}

describe('admin-only Users navigation', () => {
  it('shows the Users link only for an admin', () => {
    const adminHtml = sidebarHtml(admin);
    expect(adminHtml).toContain('Admin');
    expect(adminHtml).toContain('href="/users"');
    expect(adminHtml).toContain('Users');

    const advisorHtml = sidebarHtml({ ...robin });
    expect(advisorHtml).not.toContain('href="/users"');
    expect(advisorHtml).not.toContain('>Admin<');
  });

  it('shows an access-denied state for advisors and while the account is loading', () => {
    const denied = renderToStaticMarkup(
      <UsersAccessNotice userLoaded currentUser={robin} />
    );
    expect(denied).toContain('Admin access required');
    expect(denied).toContain('data-testid="users-access-denied"');

    const loading = renderToStaticMarkup(
      <UsersAccessNotice userLoaded={false} currentUser={null} />
    );
    expect(loading).toContain('Checking access');
    expect(loading).not.toContain('users-access-denied');

    expect(renderToStaticMarkup(
      <UsersAccessNotice userLoaded currentUser={admin} />
    )).toBe('');
  });
});

describe('Users directory', () => {
  it('lists role, status, stored email, and the fallback note, and hides self-delete', () => {
    const html = renderToStaticMarkup(
      <UserTable
        users={[admin, robin]}
        currentUser={admin}
        onEdit={() => {}}
        onResetPassword={() => {}}
        onDelete={() => {}}
      />
    );
    expect(html).toContain('Michael Moore');
    expect(html).toContain('No email on file');
    expect(html).toContain('Uses michael@petersonacquisitions.com');
    expect(html).toContain('robin@thedealteam.co');
    expect(html).toContain('Advisor');
    expect(html).toContain('Inactive');
    expect(html).toContain('aria-label="Remove Robin"');
    expect(html).not.toContain('aria-label="Remove Michael Moore"');
    expect(html).toContain('>You<');
  });

  it('renders add and edit validation inline, including the self lockout guard', () => {
    const add = renderToStaticMarkup(
      <UserAccountModal
        mode="create"
        form={{ ...EMPTY_CREATE_FORM, username: 'pat', password: 'short' }}
        errors={{
          password: 'Password must be at least 8 characters',
          username: 'Username already exists',
        }}
        saving={false}
        onChange={() => {}}
        onClose={() => {}}
        onSubmit={() => {}}
      />
    );
    expect(add).toContain('Add user');
    expect(add).toContain('Password must be at least 8 characters');
    expect(add).toContain('Username already exists');
    expect(add).toContain('pat@petersonacquisitions.com');

    const edit = renderToStaticMarkup(
      <UserAccountModal
        mode="edit"
        user={admin}
        isSelf
        form={{
          display_name: 'Michael Moore',
          email: '',
          role: 'admin',
          active: true,
          username: 'michael',
        }}
        errors={{}}
        saving={false}
        onChange={() => {}}
        onClose={() => {}}
        onSubmit={() => {}}
      />
    );
    expect(edit).toContain('You cannot change your own role.');
    expect(edit).toContain('You cannot deactivate your own account.');
    expect(edit).toContain('disabled');
    expect(edit).toContain('michael@petersonacquisitions.com');
  });

  it('shows a one-time invite confirmation with copy and done actions', () => {
    const created = renderToStaticMarkup(
      <UserAccountModal
        mode="created"
        confirmation={{
          kind: 'invite',
          displayName: 'Casey Broker',
          username: 'casey',
          password: 'temporary1',
        }}
        form={EMPTY_CREATE_FORM}
        errors={{}}
        saving={false}
        onChange={() => {}}
        onClose={() => {}}
        onSubmit={() => {}}
      />
    );
    expect(created).toContain('User created');
    expect(created).toContain('Casey Broker can now sign in');
    expect(created).toContain('shown only once');
    expect(created).toContain('https://portal.petersonacquisitions.com');
    expect(created).toContain('casey');
    expect(created).toContain('temporary1');
    expect(created).toContain('Copy invite details');
    expect(created).toContain('Done');
    expect(created).toContain('data-testid="users-invite-confirmation"');
    expect(created).not.toContain('Add user');

    const reset = renderToStaticMarkup(
      <UserAccountModal
        mode="password-done"
        confirmation={{
          kind: 'login',
          displayName: 'Robin',
          username: 'robin',
          password: 'reset-pass-9',
        }}
        form={EMPTY_CREATE_FORM}
        errors={{}}
        saving={false}
        onChange={() => {}}
        onClose={() => {}}
        onSubmit={() => {}}
      />
    );
    expect(reset).toContain('Password updated');
    expect(reset).toContain('Share these login details with Robin');
    expect(reset).toContain('Copy login details');
    expect(reset).toContain('reset-pass-9');
    expect(reset).toContain('Done');
    expect(reset).not.toContain('Copy invite details');
  });
});
