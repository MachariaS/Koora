import { greenhouseConnector, bamboohrConnector, googleSheetsConnector, airtableConnector, restApiConnector, pushApiConnector } from '@koora/connectors';
import type { ConnectorAdapter } from '@koora/connectors';

export function resolveConnector(kind: string): ConnectorAdapter {
  switch (kind) {
    case 'GREENHOUSE': return greenhouseConnector;
    case 'BAMBOOHR': return bamboohrConnector;
    case 'GOOGLE_SHEETS': return googleSheetsConnector;
    case 'AIRTABLE': return airtableConnector;
    case 'REST_API': return restApiConnector;
    case 'PUSH_API': return pushApiConnector;
    default: throw new Error(`No connector adapter registered for kind: ${kind}`);
  }
}
