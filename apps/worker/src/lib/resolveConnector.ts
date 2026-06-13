import { greenhouseConnector, googleSheetsConnector, airtableConnector } from '@koora/connectors';
import type { ConnectorAdapter } from '@koora/connectors';

export function resolveConnector(kind: string): ConnectorAdapter {
  switch (kind) {
    case 'GREENHOUSE': return greenhouseConnector;
    case 'GOOGLE_SHEETS': return googleSheetsConnector;
    case 'AIRTABLE': return airtableConnector;
    default: throw new Error(`No connector adapter registered for kind: ${kind}`);
  }
}
