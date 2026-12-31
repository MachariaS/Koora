// The organisation's date settings, read on the server (K17).
import { prisma } from '@koora/db';
import { DEFAULT_DATE_PREFS, type DatePrefs } from '@/lib/dates';

export async function getDatePrefs(organisationId: string | null | undefined): Promise<DatePrefs> {
  if (!organisationId) return DEFAULT_DATE_PREFS;
  const org = await prisma.organisation
    .findUnique({ where: { id: organisationId }, select: { dateFormat: true, timezone: true } })
    .catch(() => null);
  return org ? { dateFormat: org.dateFormat, timeZone: org.timezone } : DEFAULT_DATE_PREFS;
}
