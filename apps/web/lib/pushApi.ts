import { SITE_URL } from '@/lib/site';

/** The address a push API source receives rows at (D1.3). */
export function pushUrl(dataSourceId: string): string {
  return `${SITE_URL}/api/public/push/${dataSourceId}`;
}
