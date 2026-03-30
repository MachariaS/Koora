export interface ConnectorDefinition {
  name: string;
  kind: 'upload' | 'google-sheets' | 'airtable' | 'api';
}

export const starterConnectors: ConnectorDefinition[] = [
  { name: 'Excel / CSV Upload', kind: 'upload' },
  { name: 'Google Sheets', kind: 'google-sheets' },
  { name: 'Airtable', kind: 'airtable' }
];
