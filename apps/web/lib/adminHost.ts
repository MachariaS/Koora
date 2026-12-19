/**
 * Where the admin console lives (O5). With ADMIN_HOST set (for example
 * admin.koorahr.me), the console answers only there: its root shows the
 * console, and /admin on the customer app is a 404. Without it (local
 * development, previews) the console is at /admin on any host.
 */
export type AdminRoute = 'pass' | 'rewrite' | 'not_found' | 'console_home';

const CONSOLE_PATH = /^\/(admin|api\/admin)(\/|$)/;
// Paths the admin host serves as they are: signing in, and health checks.
const SHARED_PATH = /^\/(sign-in|api\/health)(\/|$)/;
// Where signing in sends everyone. The console has no such page, so it goes to the console's home.
const AFTER_SIGN_IN_PATH = /^\/dashboard\/?$/;

function hostname(host: string | null | undefined): string {
  return (host ?? '').toLowerCase().replace(/:\d+$/, '');
}

export function adminRoute(host: string | null | undefined, pathname: string, adminHost: string | undefined): AdminRoute {
  const configured = hostname(adminHost);
  if (!configured) return 'pass';
  const onAdminHost = hostname(host) === configured;
  if (!onAdminHost) return CONSOLE_PATH.test(pathname) ? 'not_found' : 'pass';
  if (CONSOLE_PATH.test(pathname) || SHARED_PATH.test(pathname)) return 'pass';
  if (AFTER_SIGN_IN_PATH.test(pathname)) return 'console_home';
  return 'rewrite';
}

/** The console path a request on the admin host is served from. */
export function consolePath(pathname: string): string {
  return pathname === '/' ? '/admin' : `/admin${pathname}`;
}
