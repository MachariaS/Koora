import { describe, expect, it } from 'vitest';
import { adminRoute, consolePath } from '../adminHost';

describe('admin host routing (O5)', () => {
  it('leaves everything alone without ADMIN_HOST', () => {
    expect(adminRoute('koorahr.me', '/admin/organisations', undefined)).toBe('pass');
    expect(adminRoute('localhost:3000', '/admin', '')).toBe('pass');
  });

  it('hides the console from the customer app', () => {
    expect(adminRoute('koorahr.me', '/admin', 'admin.koorahr.me')).toBe('not_found');
    expect(adminRoute('koorahr.me', '/admin/users', 'admin.koorahr.me')).toBe('not_found');
    expect(adminRoute('koorahr.me', '/api/admin/organisations/x/notes', 'admin.koorahr.me')).toBe('not_found');
    expect(adminRoute('koorahr.me', '/administrator', 'admin.koorahr.me')).toBe('pass');
    expect(adminRoute('koorahr.me', '/dashboard', 'admin.koorahr.me')).toBe('pass');
  });

  it('serves the console at the root of the admin host, and nothing else from the app', () => {
    expect(adminRoute('Admin.KooraHR.me', '/', 'admin.koorahr.me')).toBe('rewrite');
    expect(adminRoute('admin.koorahr.me:443', '/organisations', 'admin.koorahr.me')).toBe('rewrite');
    expect(adminRoute('admin.koorahr.me', '/admin/users', 'admin.koorahr.me')).toBe('pass');
    expect(adminRoute('admin.koorahr.me', '/api/admin/announcements', 'admin.koorahr.me')).toBe('pass');
    expect(adminRoute('admin.koorahr.me', '/sign-in/factor-two', 'admin.koorahr.me')).toBe('pass');
    expect(consolePath('/')).toBe('/admin');
    expect(consolePath('/organisations')).toBe('/admin/organisations');
  });

  it('sends staff to the console after signing in on the admin host', () => {
    expect(adminRoute('admin.koorahr.me', '/dashboard', 'admin.koorahr.me')).toBe('console_home');
    expect(adminRoute('admin.koorahr.me', '/dashboard/x', 'admin.koorahr.me')).toBe('rewrite');
    expect(adminRoute('koorahr.me', '/dashboard', 'admin.koorahr.me')).toBe('pass');
    expect(adminRoute('admin.koorahr.me', '/dashboard', undefined)).toBe('pass');
  });
});
