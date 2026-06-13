export type { ConnectorAdapter, ConnectionResult, SyncResult, DetectColumnsResult } from './types';
export { greenhouseConnector } from './connectors/greenhouse';
export { googleSheetsConnector, makeOAuth2Client } from './connectors/googleSheets';
export type { GoogleSheetsCredentials } from './connectors/googleSheets';
