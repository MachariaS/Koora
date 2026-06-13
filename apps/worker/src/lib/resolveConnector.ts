import { greenhouseConnector, googleSheetsConnector } from '@talent-analytics/connectors';
import type { ConnectorAdapter } from '@talent-analytics/connectors';

export function resolveConnector(kind: string): ConnectorAdapter {
  switch (kind) {
    case 'GREENHOUSE': return greenhouseConnector;
    case 'GOOGLE_SHEETS': return googleSheetsConnector;
    default: throw new Error(`No connector adapter registered for kind: ${kind}`);
  }
}
