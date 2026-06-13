import type { DataSource, PrismaClient } from '@prisma/client';

// ── Result types ──────────────────────────────────────────────────────────────

export interface ConnectionResult {
  success: boolean;
  /** Opaque credentials to persist in DataSource.credentials */
  credentials?: unknown;
  error?: string;
  /** Returned for OAuth connectors — the web layer should redirect here */
  redirectUrl?: string;
}

export interface SyncResult {
  rowsSynced: number;
  rowsFailed: number;
  errors: string[];
}

export interface DetectColumnsResult {
  columns: string[];
  sampleRows: Record<string, string>[];
}

// ── Connector interface ───────────────────────────────────────────────────────

export interface ConnectorAdapter {
  /**
   * Initiate a connection. For API-key connectors validates and returns credentials.
   * For OAuth connectors returns a redirectUrl the UI should navigate to.
   */
  connect(credentials: unknown): Promise<ConnectionResult>;

  /**
   * Pull data from the source and upsert records via Prisma.
   * Called by the background worker.
   */
  sync(dataSource: DataSource, prisma: PrismaClient): Promise<SyncResult>;

  /** Revoke access / clean up. */
  disconnect(dataSource: DataSource): Promise<void>;

  /** Quick connectivity probe — used during the connect wizard to validate creds. */
  testConnection(credentials: unknown): Promise<boolean>;

  /**
   * Fetch the source's column headers and a few sample rows, for building
   * FieldMapping suggestions before the first sync. Only implemented by
   * spreadsheet-like connectors (e.g. Google Sheets, CSV); connectors with a
   * fixed schema (e.g. Greenhouse) don't need this.
   */
  detectColumns?(dataSource: DataSource): Promise<DetectColumnsResult>;
}
