// Choices offered in the sign-up wizard and organisation settings (O1, O2).
// No imports, so client components can use them too.

export const SIZE_BANDS: Record<'S1_50' | 'S51_250' | 'S251_1000' | 'S1000_PLUS', string> = {
  S1_50: '1–50',
  S51_250: '51–250',
  S251_1000: '251–1,000',
  S1000_PLUS: '1,000+',
};

export const DATE_FORMATS: Record<'DMY' | 'MDY' | 'YMD', string> = {
  DMY: 'DD/MM/YYYY',
  MDY: 'MM/DD/YYYY',
  YMD: 'YYYY-MM-DD',
};

/** The day a week starts on is kept as 1 for Monday to 7 for Sunday. */
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/** How unusual a month must be before Koora raises an alert (A1): less likely than one in this many when nothing has changed. */
export const ALERT_SENSITIVITIES = {
  fewer: { label: 'Fewer', note: 'Only the most unusual months.', oneIn: 5000 },
  balanced: { label: 'Balanced', note: 'Clear changes, with very few false alarms.', oneIn: 500 },
  more: { label: 'More', note: 'Smaller changes too. Now and then one is only chance.', oneIn: 100 },
} as const;
export type AlertSensitivity = keyof typeof ALERT_SENSITIVITIES;

export const GOALS = {
  HIRING: 'Hiring',
  ATTRITION: 'Attrition',
  HEADCOUNT: 'Headcount',
  COSTS: 'Costs',
} as const;
export type Goal = keyof typeof GOALS;

export const INDUSTRIES = [
  'Agriculture',
  'Banking and financial services',
  'Construction and real estate',
  'Education',
  'Energy and utilities',
  'Government and public sector',
  'Healthcare',
  'Hospitality and tourism',
  'Insurance',
  'Logistics and transport',
  'Manufacturing',
  'Media and entertainment',
  'Non-profit and NGO',
  'Professional services',
  'Retail and consumer goods',
  'Technology',
  'Telecommunications',
  'Other',
] as const;

/** Systems the wizard offers, and the Koora connector each one maps to, if any. */
export const SYSTEM_OPTIONS = {
  hr: ['BambooHR', 'Workday', 'SAP SuccessFactors', 'Sage HR', 'Spreadsheets', 'Other', 'None'],
  ats: ['Greenhouse', 'Lever', 'Workable', 'BrighterMonday', 'Spreadsheets', 'Other', 'None'],
  payroll: ['Sage', 'Workpay', 'QuickBooks', 'Spreadsheets', 'Other', 'None'],
} as const;

export const CONNECTOR_FOR_SYSTEM: Record<string, string> = {
  BambooHR: 'BAMBOOHR',
  Greenhouse: 'GREENHOUSE',
  Spreadsheets: 'GOOGLE_SHEETS',
};


/** Countries offered in the wizard, as ISO 3166 alpha-2 codes. Others can be added in Settings. */
export const COUNTRY_CODES = [
  'KE', 'UG', 'TZ', 'RW', 'BI', 'ET', 'SO', 'SS', 'CD', 'NG', 'GH', 'ZA', 'ZM', 'ZW', 'MW', 'MZ', 'BW', 'NA', 'EG', 'MA',
  'SN', 'CI', 'CM', 'AE', 'SA', 'QA', 'IN', 'PK', 'GB', 'IE', 'DE', 'FR', 'NL', 'US', 'CA', 'AU', 'SG', 'CN', 'JP', 'BR',
] as const;

/** Currencies offered first; any three-letter code is accepted. */
export const CURRENCIES = ['KES', 'UGX', 'TZS', 'RWF', 'ETB', 'NGN', 'GHS', 'ZAR', 'USD', 'EUR', 'GBP', 'AED', 'INR'] as const;

export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;
