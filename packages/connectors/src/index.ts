export type { ConnectorAdapter, ConnectionResult, SyncResult, DetectColumnsResult } from './types';
export { greenhouseConnector } from './connectors/greenhouse';
export { googleSheetsConnector, makeOAuth2Client } from './connectors/googleSheets';
export type { GoogleSheetsCredentials } from './connectors/googleSheets';
export { airtableConnector, listAirtableBases, listAirtableTables } from './connectors/airtable';
export type { AirtableCredentials, AirtableBase, AirtableTable } from './connectors/airtable';
export {
  encryptCredentials,
  decryptCredentials,
  isEncryptedCredentials,
  needsReencryption,
  currentCredentialsKeyVersion,
} from './lib/credentials';
export type { EncryptedCredentials } from './lib/credentials';
