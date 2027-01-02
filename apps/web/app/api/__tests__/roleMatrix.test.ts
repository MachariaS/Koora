import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Who may call what (O3). Every route below runs against a database mock that
// knows only the caller and one dashboard they built; anything past the role
// check may fail on the missing data, which still shows the check let them by.

type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
const state = vi.hoisted(() => ({ role: 'OWNER' as string }));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'clerk_1' }),
  currentUser: async () => ({ id: 'clerk_1', emailAddresses: [{ emailAddress: 'me@acme.co' }] }),
}));
vi.mock('@/lib/email', () => ({
  emailConfigured: () => false,
  sendEmail: async () => ({ sent: false, reason: 'not configured' }),
}));
vi.mock('@koora/db', async () => {
  const actual = await vi.importActual<object>('@koora/db');
  const user = () => ({ id: 'u1', clerkId: 'clerk_1', organisationId: 'org1', role: state.role, name: 'Me', email: 'me@acme.co' });
  const layout = { id: 'x1', organisationId: 'org1', createdByUserId: 'u1', name: 'Mine', layout: [] };
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_t, op: string) => async (args?: { data?: object }) => {
          if (op === 'findUnique' || op === 'findFirst' || op === 'findUniqueOrThrow' || op === 'findFirstOrThrow') {
            if (name === 'user') return user();
            if (name === 'dashboardLayout') return layout;
            return null;
          }
          if (op === 'findMany' || op === 'groupBy') return [];
          if (op === 'count') return 0;
          if (op === 'aggregate') return {};
          if (op.endsWith('Many')) return { count: 0 };
          return { id: 'x1', createdAt: new Date(), ...(args?.data ?? {}) };
        },
      },
    );
  const prisma: Record<string, unknown> = new Proxy(
    {},
    {
      get: (_t, name: string) => {
        if (name === '$transaction') {
          return async (arg: unknown) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg as unknown[]));
        }
        if (name.startsWith('$') || name === 'then') return undefined;
        return model(name);
      },
    },
  );
  return { ...actual, prisma };
});

const params = { params: Promise.resolve({ id: 'x1' }) };
const req = (body?: unknown, url = 'http://localhost/api/x') =>
  new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

type Call = () => Promise<Response>;
/** The status, or 'passed' when the route got past the role check and then failed on missing data. */
async function statusOf(call: Call): Promise<number | 'passed'> {
  try {
    return (await call()).status;
  } catch {
    return 'passed';
  }
}

const routes: Record<string, { allowed: Role[]; call: () => Promise<Call> }> = {
  // Owners and Admins only.
  'bamboohr connect': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../connectors/bamboohr/connect/route'); return () => m.POST(req({})); } },
  'connectors PATCH': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../connectors/[id]/route'); return () => m.PATCH(req({ name: 'n' }), params); } },
  'imports upload-url POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../imports/upload-url/route'); return () => m.POST(req({ fileName: 'a.csv', contentType: 'text/csv', size: 10 })); } },
  'sheet tabs GET': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../data-sources/[id]/tabs/route'); return () => m.GET(req(), params); } },
  'sheet tabs POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../data-sources/[id]/tabs/route'); return () => m.POST(req({ tabs: [{ sheetId: 0, as: 'people' }] }), params); } },
  'rest api connect POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../connectors/rest-api/connect/route'); return () => m.POST(req({})); } },
  'push api connect POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../connectors/push-api/connect/route'); return () => m.POST(req({ name: 'Payroll' })); } },
  'push api key POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../connectors/push-api/[id]/key/route'); return () => m.POST(req(), params); } },
  'import restart POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../imports/[id]/restart/route'); return () => m.POST(req(), params); } },
  'data-source schedule PUT': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../data-sources/[id]/schedule/route'); return () => m.PUT(req({ frequency: 'DAILY' }), params); } },
  'dashboard shares POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../dashboard/layouts/[id]/shares/route'); return () => m.POST(req({}), params); } },
  'support access GET': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../organisation/support-access/route'); return () => m.GET(); } },
  'support access POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../organisation/support-access/route'); return () => m.POST(req({ scope: 'VIEW', duration: '24h' })); } },
  'support access DELETE': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../organisation/support-access/[id]/route'); return () => m.DELETE(req(), params); } },
  'audit GET': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../audit/route'); return () => m.GET(new NextRequest('http://localhost/api/audit')); } },
  'data quality ask POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../data-quality/ask/route'); return () => m.POST(req({})); } },
  'metric PATCH': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../metrics/[id]/route'); return () => m.PATCH(req({ name: 'n' }), params); } },
  'branding PATCH': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../organisation/branding/route'); return () => m.PATCH(req({})); } },
  'profile PATCH': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../organisation/profile/route'); return () => m.PATCH(req({ section: 'preferences', data: { timezone: 'Africa/Nairobi', currency: 'KES', fiscalYearStart: 1, dateFormat: 'DMY' } })); } },
  'digest PUT': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../settings/digest/route'); return () => m.PUT(req({})); } },
  'card sets GET': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../card-sets/route'); return () => m.GET(new NextRequest('http://localhost/api/card-sets')); } },
  'card sets POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../card-sets/route'); return () => m.POST(req({ datasetId: 'd1', purpose: 'other' })); } },
  'setup checklist GET': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../setup/route'); return () => m.GET(new NextRequest('http://localhost/api/setup?layout=x1')); } },
  'setup checklist PATCH': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../setup/route'); return () => m.PATCH(req({ hidden: true })); } },
  'alert sensitivity PUT': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../alerts/settings/route'); return () => m.PUT(req({ sensitivity: 'more' })); } },
  'alert records GET': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../alerts/[id]/records/route'); return () => m.GET(req(), params); } },
  'team fields GET': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../team/fields/route'); return () => m.GET(); } },
  'team invite POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../team/route'); return () => m.POST(req({ email: 'new@acme.co', role: 'VIEWER' })); } },
  'member role PATCH': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../team/members/[id]/route'); return () => m.PATCH(req({ role: 'VIEWER' }), params); } },
  'invite resend POST': { allowed: ['OWNER', 'ADMIN'], call: async () => { const m = await import('../team/invites/[id]/resend/route'); return () => m.POST(req(), params); } },

  // Anyone but a Viewer: building dashboards and using the AI.
  'layouts POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../dashboard/layouts/route'); return () => m.POST(req({ name: 'New' })); } },
  'layout POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../dashboard/layout/route'); return () => m.POST(req({ layout: [] })); } },
  'layout rename PATCH': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../dashboard/layouts/[id]/route'); return () => m.PATCH(req({ name: 'Renamed' }), params); } },
  'layout DELETE': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../dashboard/layouts/[id]/route'); return () => m.DELETE(req(), params); } },
  'layout copy POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../dashboard/layouts/[id]/copy/route'); return () => m.POST(req({}), params); } },
  'agent POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../agent/route'); return () => m.POST(req({ message: 'hi' })); } },
  'agent task POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../agent/tasks/route'); return () => m.POST(req({})); } },
  'version apply POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../agent/versions/[id]/apply/route'); return () => m.POST(req(), params); } },
  'version reject POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../agent/versions/[id]/reject/route'); return () => m.POST(req(), params); } },
  'version undo POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../agent/versions/[id]/undo/route'); return () => m.POST(req(), params); } },
  'copilot POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../copilot/route'); return () => m.POST(req({ messages: [] })); } },
  'alert check POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../alerts/check/route'); return () => m.POST(); } },
  'insights suggest POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER'], call: async () => { const m = await import('../insights/route'); return () => m.POST(req({ type: 'suggest' })); } },

  // Everyone, Viewers included.
  'help threads GET': { allowed: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'], call: async () => { const m = await import('../support/threads/route'); return () => m.GET(); } },
  'help threads POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'], call: async () => { const m = await import('../support/threads/route'); return () => m.POST(req({})); } },
  'team GET': { allowed: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'], call: async () => { const m = await import('../team/route'); return () => m.GET(); } },
  'new alerts GET': { allowed: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'], call: async () => { const m = await import('../alerts/route'); return () => m.GET(); } },
  'own alert settings PATCH': { allowed: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'], call: async () => { const m = await import('../alerts/route'); return () => m.PATCH(req({ emails: true })); } },
  'alert mutes POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'], call: async () => { const m = await import('../alerts/mutes/route'); return () => m.POST(req({ card: { widgetType: 'kpi-hires', config: {} }, muted: true })); } },
  'alert card states POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'], call: async () => { const m = await import('../alerts/cards/route'); return () => m.POST(req({ cards: [] })); } },
  'metrics GET': { allowed: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'], call: async () => { const m = await import('../metrics/route'); return () => m.GET(new NextRequest('http://localhost/api/metrics')); } },
  'insights explain POST': { allowed: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'], call: async () => { const m = await import('../insights/route'); return () => m.POST(req({ type: 'explain' })); } },

  // The Owner alone.
  'organisation DELETE': { allowed: ['OWNER'], call: async () => { const m = await import('../organisation/route'); return () => m.DELETE(req({ confirm: 'x' })); } },
  'owner transfer POST': { allowed: ['OWNER'], call: async () => { const m = await import('../team/owner-transfer/route'); return () => m.POST(req({ userId: 'u9' })); } },
};

beforeEach(() => {
  state.role = 'OWNER';
});

describe('role matrix (O3)', () => {
  for (const role of ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as Role[]) {
    it(`gives a${role === 'OWNER' || role === 'ADMIN' ? 'n' : ''} ${role} exactly their routes`, async () => {
      state.role = role;
      const wrong: string[] = [];
      for (const [name, route] of Object.entries(routes)) {
        const status = await statusOf(await route.call());
        const refused = status === 403;
        if (refused === route.allowed.includes(role)) wrong.push(`${name}: ${status}`);
      }
      expect(wrong).toEqual([]);
    }, 30_000);
  }
});
