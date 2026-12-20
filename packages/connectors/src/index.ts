export type { ConnectorAdapter, ConnectionResult, SyncResult, DetectColumnsResult } from './types';
export { greenhouseConnector } from './connectors/greenhouse';
export { bamboohrConnector, BAMBOOHR_FIELDS, isBlockedBambooField } from './connectors/bamboohr';
export type { BambooHRCredentials } from './connectors/bamboohr';
export { googleSheetsConnector, makeOAuth2Client } from './connectors/googleSheets';
export type { GoogleSheetsCredentials } from './connectors/googleSheets';
export { airtableConnector, listAirtableBases } from './connectors/airtable';
export type { AirtableCredentials, AirtableBase } from './connectors/airtable';
export { isTableKind, listSourceTables, readSourceRows, TABLE_KINDS } from './lib/tables';
export type { SourceTable, TableKind } from './lib/tables';
export {
  encryptCredentials,
  decryptCredentials,
  isEncryptedCredentials,
  needsReencryption,
  currentCredentialsKeyVersion,
} from './lib/credentials';
export type { EncryptedCredentials } from './lib/credentials';
export { SYNCABLE_KINDS, isSyncableKind, nextSyncTime } from './lib/schedule';
export type { SyncFrequency, SyncSchedule } from './lib/schedule';
