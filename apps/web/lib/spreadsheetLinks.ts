// Google Sheets links pasted into the Connect window, one or several at once.
// Used by the window and by the route that starts the Google sign-in.

export const MAX_SPREADSHEETS = 10;

const VALID_SHEET_ID = /^[a-zA-Z0-9_-]{20,60}$/;

/** The spreadsheet IDs in pasted text: links (…/d/<id>/edit) or bare IDs, separated by lines, spaces or commas. */
export function readSpreadsheetLinks(text: string): { ids: string[] } | { error: string } {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return { error: 'Paste at least one Google Sheets link.' };
  const ids = new Set<string>();
  for (const part of parts) {
    const id = part.match(/\/d\/([a-zA-Z0-9_-]+)/)?.[1] ?? part;
    if (!VALID_SHEET_ID.test(id)) return { error: `"${part.slice(0, 80)}" is not a Google Sheets link.` };
    ids.add(id);
  }
  if (ids.size > MAX_SPREADSHEETS) return { error: `Connect up to ${MAX_SPREADSHEETS} spreadsheets at a time.` };
  return { ids: [...ids] };
}
