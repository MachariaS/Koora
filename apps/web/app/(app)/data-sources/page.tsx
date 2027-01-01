'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { MappingModal, type MappingSaved } from '@/components/data-sources/MappingModal';
import { SheetTabsModal, type SheetTabsChosen, type TableKind } from '@/components/data-sources/SheetTabsModal';
import { RestApiModal } from '@/components/data-sources/RestApiModal';
import { ConnectSystem } from '@/components/data-sources/ConnectSystem';
import { ReadyCards } from '@/components/cards/ReadyCards';
import { PushApiModal } from '@/components/data-sources/PushApiModal';
import type { SheetImport } from '@/lib/sheetSources';
import { readSpreadsheetLinks } from '@/lib/spreadsheetLinks';
import { sessionFetch } from '@/lib/sessionFetch';
import { useDates } from '@/components/DatePrefsProvider';

// ── Types ─────────────────────────────────────────────────────────────────────

interface FieldMappingSummary {
  id: string;
  sourceField: string;
  canonicalField: string;
  confidence: number;
  confirmedByUser: boolean;
}

interface DataSourceRow {
  id: string;
  name: string;
  kind: string;
  status: string;
  lastSyncedAt: string | null;
  createdAt: string;
  syncFrequency: 'MANUAL' | 'DAILY' | 'WEEKLY';
  syncDayOfWeek: number;
  syncHour: number;
  nextSyncAt: string | null;
  lastSyncAttemptAt: string | null;
  lastSyncError: string | null;
  syncFailureCount: number;
  _count: { employees: number; importRuns: number; datasetRows: number };
  /** The dataset its rows are in, when they are not people. */
  datasetName?: string | null;
  /** A Google Sheets tab chosen as other data, mapped on the import page. */
  sheetImport?: SheetImport | null;
  fieldMappings: FieldMappingSummary[];
  /** An upload whose file the retention job deleted (F3.9): its mapping can no longer be edited. */
  fileExpired?: boolean;
  /** Rows the last import could not read, when some others went in (K10). */
  rowsFailed?: { failed: number; total: number } | null;
}

// ── Icons ─────────────────────────────────────────────────────────────────────

const KIND_ICON: Record<string, string> = {
  CSV: 'CSV',
  GREENHOUSE: 'GH',
  GOOGLE_SHEETS: 'GS',
  LEVER: 'LV',
  BAMBOOHR: 'BH',
  AIRTABLE: 'AT',
  REST_API: 'API',
  PUSH_API: 'PSH',
  WORKDAY: 'WD',
  CUSTOM: '…',
};

const KIND_COLOUR: Record<string, string> = {
  CSV: 'bg-emerald-900 text-emerald-400 border-emerald-800',
  GREENHOUSE: 'bg-green-900 text-green-400 border-green-800',
  GOOGLE_SHEETS: 'bg-blue-900 text-blue-400 border-blue-800',
  LEVER: 'bg-violet-900 text-violet-400 border-violet-800',
  BAMBOOHR: 'bg-lime-900 text-lime-400 border-lime-800',
  AIRTABLE: 'bg-rose-900 text-rose-400 border-rose-800',
  REST_API: 'bg-cyan-900 text-cyan-400 border-cyan-800',
  PUSH_API: 'bg-sky-900 text-sky-400 border-sky-800',
  WORKDAY: 'bg-amber-900 text-amber-400 border-amber-800',
  CUSTOM: 'bg-neutral-800 text-neutral-400 border-neutral-700',
};

const STATUS_BADGE: Record<string, string> = {
  ACTIVE: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
  ERROR: 'bg-red-500/15 text-red-400 ring-red-500/30',
  PENDING: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
  DISCONNECTED: 'bg-neutral-500/15 text-neutral-400 ring-neutral-500/30',
};

function StatusBadge({ status }: { status: string }) {
  const cls = STATUS_BADGE[status] ?? STATUS_BADGE['DISCONNECTED'];
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${cls}`}>
      {status.charAt(0) + status.slice(1).toLowerCase()}
    </span>
  );
}

function KindBadge({ kind }: { kind: string }) {
  const colour = KIND_COLOUR[kind] ?? KIND_COLOUR['CUSTOM'];
  return (
    <span
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-[10px] font-bold tracking-wide ${colour}`}
    >
      {KIND_ICON[kind] ?? '?'}
    </span>
  );
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// ── Modal shell ───────────────────────────────────────────────────────────────

function Modal({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-neutral-900 p-6 ring-1 ring-neutral-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

// ── CSV upload modal (reuses existing upload logic) ───────────────────────────

// MIME types as well as extensions: Safari's picker can refuse files that
// only match by extension.
const ACCEPTED = '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// Must match MAX_IMPORT_BYTES and MAX_XLSX_BYTES in @koora/storage (F3.8).
const MAX_BYTES = { csv: 50 * 1024 * 1024, xlsx: 10 * 1024 * 1024 };

function CsvModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function pick(f: File) {
    const ext = f.name.split('.').pop()?.toLowerCase();
    if (ext !== 'csv' && ext !== 'xlsx') { setError('Only .csv and .xlsx files.'); return; }
    if (f.size > MAX_BYTES[ext]) {
      setError(ext === 'xlsx' ? 'Excel files can be at most 10 MB. Save it as CSV to import up to 50 MB.' : 'File exceeds 50 MB.');
      return;
    }
    setFile(f); setError(null);
  }

  /** Sends a body with upload progress; resolves with the status and response text. */
  function send(method: string, url: string, body: XMLHttpRequestBodyInit, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; text: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
      });
      xhr.addEventListener('load', () => resolve({ status: xhr.status, text: xhr.responseText }));
      xhr.addEventListener('error', () => reject(new Error('Network error.')));
      xhr.open(method, url);
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.send(body);
    });
  }

  const errorOf = (text: string, fallback: string) => {
    try { return (JSON.parse(text) as { error?: string }).error ?? fallback; } catch { return fallback; }
  };

  /**
   * Files go straight to storage with a signed URL (F3.8), then the import is
   * started; without a bucket (local development) they post to the app.
   */
  async function upload() {
    if (!file) return;
    setUploading(true); setError(null); setProgress(0);
    try {
      const contentType = file.type || 'application/octet-stream';
      const ticket = await fetch('/api/imports/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, size: file.size, contentType }),
      });
      const t = (await ticket.json().catch(() => ({}))) as { error?: string; direct?: boolean; uploadUrl?: string; fileKey?: string };
      if (!ticket.ok) throw new Error(t.error ?? 'Upload failed.');

      let result: { status: number; text: string };
      if (t.direct && t.uploadUrl && t.fileKey) {
        const put = await send('PUT', t.uploadUrl, file, { 'Content-Type': contentType });
        if (put.status < 200 || put.status >= 300) throw new Error('Upload to storage failed. Try again.');
        result = await send('POST', '/api/imports/upload/complete', JSON.stringify({ fileKey: t.fileKey, fileName: file.name }), {
          'Content-Type': 'application/json',
        });
      } else {
        const fd = new FormData(); fd.append('file', file);
        result = await send('POST', '/api/imports/upload', fd);
      }
      if (result.status < 200 || result.status >= 300) throw new Error(errorOf(result.text, 'Upload failed.'));

      const d = JSON.parse(result.text) as { importRunId: string };
      onSuccess();
      router.push(`/imports/${d.importRunId}/map`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <h2 className="mb-4 text-base font-semibold text-white">Upload CSV or Excel file</h2>
      <div
        className="flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed border-neutral-700 p-8 text-center transition hover:border-neutral-600"
        onClick={() => inputRef.current?.click()}
      >
        <svg className="h-10 w-10 text-neutral-600" fill="none" viewBox="0 0 48 48">
          <path d="M24 32V20m0 0-5 5m5-5 5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M36 34a8 8 0 1 0-4.42-14.66A12 12 0 1 0 14 34" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        {file
          ? <p className="text-sm font-medium text-neutral-300">{file.name}</p>
          : <p className="text-sm text-neutral-500">Click to browse · .csv up to 50 MB or .xlsx up to 10 MB</p>}
        <input ref={inputRef} type="file" accept={ACCEPTED} className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); }} />
      </div>
      {uploading && (
        <div className="mt-3 space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-800">
            <div className="h-full rounded-full bg-teal-500 transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="text-right text-xs text-neutral-500">{progress}%</p>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      <div className="mt-5 flex gap-2">
        <button onClick={onClose} className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200">Cancel</button>
        <button onClick={upload} disabled={!file || uploading} className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50">
          {uploading ? 'Uploading…' : 'Upload'}
        </button>
      </div>
    </Modal>
  );
}

// ── Greenhouse modal ──────────────────────────────────────────────────────────

function GreenhouseModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [apiKey, setApiKey] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    if (!apiKey.trim()) { setError('API key is required.'); return; }
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/connectors/greenhouse/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: apiKey.trim(), name: name.trim() || 'Greenhouse' }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) { setError(body.error ?? 'Connection failed.'); return; }
      onSuccess();
    } catch {
      setError('Network error.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <div className="mb-4 flex items-center gap-3">
        <KindBadge kind="GREENHOUSE" />
        <h2 className="text-base font-semibold text-white">Connect Greenhouse</h2>
      </div>
      <p className="mb-4 text-sm text-neutral-400">
        Enter your Greenhouse Harvest API key. Find it in Greenhouse → Configure → Dev Center → API Credential Management.
      </p>
      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">Source name (optional)</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Greenhouse — Acme Corp"
          className="w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white placeholder-neutral-600 focus:border-teal-500 focus:outline-none" />
      </label>
      <label className="mt-3 block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">Harvest API key *</span>
        <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} type="password" placeholder="••••••••••••••••"
          className="w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white placeholder-neutral-600 focus:border-teal-500 focus:outline-none" />
      </label>
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      <div className="mt-5 flex gap-2">
        <button onClick={onClose} className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200">Cancel</button>
        <button onClick={connect} disabled={loading} className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50">
          {loading ? 'Connecting…' : 'Connect'}
        </button>
      </div>
    </Modal>
  );
}

// ── BambooHR modal ────────────────────────────────────────────────────────────

function BambooHRModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [subdomain, setSubdomain] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    if (!subdomain.trim() || !apiKey.trim()) { setError('Subdomain and API key are required.'); return; }
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/connectors/bamboohr/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subdomain: subdomain.trim(), apiKey: apiKey.trim(), name: name.trim() || 'BambooHR' }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) { setError(body.error ?? 'Connection failed.'); return; }
      onSuccess();
    } catch {
      setError('Network error.');
    } finally {
      setLoading(false);
    }
  }

  const input = 'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white placeholder-neutral-600 focus:border-teal-500 focus:outline-none';
  return (
    <Modal onClose={onClose}>
      <div className="mb-4 flex items-center gap-3">
        <KindBadge kind="BAMBOOHR" />
        <h2 className="text-base font-semibold text-white">Connect BambooHR</h2>
      </div>
      <p className="mb-4 text-sm text-neutral-400">
        Koora reads names, work email, department, division, job title, location, hire and leaving dates, status,
        employment type, manager and job history. It never asks for pay, identity numbers, date of birth, gender,
        ethnicity or health. Create an API key in BambooHR under your name → API Keys.
      </p>
      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">Source name (optional)</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="BambooHR — Acme Corp" className={input} />
      </label>
      <label className="mt-3 block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">Subdomain *</span>
        <span className="flex items-center gap-2">
          <input value={subdomain} onChange={(e) => setSubdomain(e.target.value)} placeholder="acme" className={input} />
          <span className="shrink-0 text-sm text-neutral-500">.bamboohr.com</span>
        </span>
      </label>
      <label className="mt-3 block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">API key *</span>
        <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} type="password" placeholder="••••••••••••••••" className={input} />
      </label>
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      <div className="mt-5 flex gap-2">
        <button onClick={onClose} className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200">Cancel</button>
        <button onClick={connect} disabled={loading} className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50">
          {loading ? 'Connecting…' : 'Connect'}
        </button>
      </div>
    </Modal>
  );
}

// ── Google Sheets modal ───────────────────────────────────────────────────────

function GoogleSheetsModal({ onClose }: { onClose: () => void }) {
  const [links, setLinks] = useState('');
  const [error, setError] = useState<string | null>(null);

  function startOAuth() {
    const read = readSpreadsheetLinks(links);
    if ('error' in read) { setError(read.error); return; }
    window.location.href = `/api/connectors/google/auth?spreadsheetId=${encodeURIComponent(read.ids.join(','))}`;
  }

  return (
    <Modal onClose={onClose}>
      <div className="mb-4 flex items-center gap-3">
        <KindBadge kind="GOOGLE_SHEETS" />
        <h2 className="text-base font-semibold text-white">Connect Google Sheets</h2>
      </div>
      <p className="mb-4 text-sm text-neutral-400">
        Paste the link to your spreadsheet, or several with one on each line. After you sign in to Google,
        you choose which tabs to read.
      </p>
      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">Spreadsheet links *</span>
        <textarea value={links} onChange={(e) => { setLinks(e.target.value); setError(null); }} rows={4}
          placeholder="https://docs.google.com/spreadsheets/d/…/edit"
          className="w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 font-mono text-sm text-white placeholder-neutral-600 focus:border-teal-500 focus:outline-none" />
      </label>
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      <div className="mt-5 flex gap-2">
        <button onClick={onClose} className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200">Cancel</button>
        <button onClick={startOAuth} disabled={!links.trim()} className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50">
          Authorise with Google →
        </button>
      </div>
    </Modal>
  );
}

// ── Airtable modal ────────────────────────────────────────────────────────────

interface AirtableBaseOption {
  id: string;
  name: string;
}

function AirtableModal({ onClose, onConnected }: { onClose: () => void; onConnected: (dataSourceId: string) => void }) {
  const [step, setStep] = useState<'token' | 'base'>('token');
  const [apiKey, setApiKey] = useState('');
  const [bases, setBases] = useState<AirtableBaseOption[]>([]);
  const [baseId, setBaseId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadBases() {
    if (!apiKey.trim()) { setError('Personal access token is required.'); return; }
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/connectors/airtable/bases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: apiKey.trim() }),
      });
      const body = (await res.json()) as { bases?: AirtableBaseOption[]; error?: string };
      if (!res.ok || !body.bases) { setError(body.error ?? 'Could not list bases.'); return; }
      if (body.bases.length === 0) { setError('No bases found for this token.'); return; }
      setBases(body.bases);
      setBaseId(body.bases[0]!.id);
      setStep('base');
    } catch {
      setError('Network error.');
    } finally {
      setLoading(false);
    }
  }

  async function connect() {
    if (!baseId) return;
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/connectors/airtable/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: apiKey.trim(), baseId }),
      });
      const body = (await res.json()) as { dataSourceId?: string; error?: string };
      if (!res.ok || !body.dataSourceId) { setError(body.error ?? 'Connection failed.'); return; }
      onConnected(body.dataSourceId);
    } catch {
      setError('Network error.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <div className="mb-4 flex items-center gap-3">
        <KindBadge kind="AIRTABLE" />
        <h2 className="text-base font-semibold text-white">Connect Airtable</h2>
      </div>

      {step === 'token' && (
        <>
          <p className="mb-4 text-sm text-neutral-400">
            Create a personal access token in Airtable with{' '}
            <span className="font-mono text-neutral-300">data.records:read</span> and{' '}
            <span className="font-mono text-neutral-300">schema.bases:read</span> scopes.
          </p>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-neutral-400">Personal access token *</span>
            <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} type="password" placeholder="pat••••••••••••••••"
              className="w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white placeholder-neutral-600 focus:border-teal-500 focus:outline-none" />
          </label>
        </>
      )}

      {step === 'base' && (
        <>
          <p className="mb-4 text-sm text-neutral-400">Select a base. You choose which of its tables to read next.</p>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-neutral-400">Base *</span>
            <select value={baseId} onChange={(e) => setBaseId(e.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white focus:border-teal-500 focus:outline-none">
              {bases.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        </>
      )}

      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}

      <div className="mt-5 flex gap-2">
        <button
          onClick={() => (step === 'token' ? onClose() : setStep('token'))}
          className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200"
        >
          {step === 'token' ? 'Cancel' : 'Back'}
        </button>
        {step === 'token' && (
          <button onClick={loadBases} disabled={loading} className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50">
            {loading ? 'Checking…' : 'Continue'}
          </button>
        )}
        {step === 'base' && (
          <button onClick={connect} disabled={loading} className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50">
            {loading ? 'Connecting…' : 'Choose tables'}
          </button>
        )}
      </div>
    </Modal>
  );
}

// ── Disconnect confirm modal ──────────────────────────────────────────────────

function DisconnectModal({
  source,
  onClose,
  onConfirm,
}: {
  source: DataSourceRow;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [purge, setPurge] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const records = [
    source._count.employees > 0 && `${source._count.employees.toLocaleString()} employee record${source._count.employees === 1 ? '' : 's'}`,
    source._count.datasetRows > 0 && `${source._count.datasetRows.toLocaleString()} dataset row${source._count.datasetRows === 1 ? '' : 's'}`,
  ].filter(Boolean).join(' and ');

  async function disconnect() {
    setLoading(true); setError(null);
    try {
      const res = await fetch(`/api/connectors/${source.id}${purge ? '?purge=1' : ''}`, { method: 'DELETE' });
      if (!res.ok) { setError('Could not delete this data source.'); return; }
      onConfirm();
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <h2 className="mb-2 text-base font-semibold text-white">Delete data source?</h2>
      <p className="mb-4 text-sm text-neutral-400">
        This removes <strong className="text-neutral-200">{source.name}</strong> with its column mappings and
        import history.
      </p>
      {records && (
        <label className="mb-5 flex cursor-pointer items-start gap-3 rounded-xl border border-neutral-800 bg-neutral-950/50 p-3">
          <input type="checkbox" checked={purge} onChange={(e) => setPurge(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-red-500" />
          <span className="text-sm text-neutral-300">
            Also delete the {records} imported from it
            <span className="mt-0.5 block text-xs text-neutral-500">
              {purge ? 'They will disappear from your dashboard. This cannot be undone.' : 'They stay on your dashboard.'}
            </span>
          </span>
        </label>
      )}
      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button onClick={onClose} className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200">Cancel</button>
        <button onClick={disconnect} disabled={loading} className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50">
          {loading ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </Modal>
  );
}

// ── Rename modal ──────────────────────────────────────────────────────────────

function RenameModal({
  source,
  onClose,
  onSaved,
}: {
  source: DataSourceRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(source.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true); setError(null);
    try {
      const res = await fetch(`/api/connectors/${source.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });
      if (!res.ok) {
        setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Could not rename.');
        return;
      }
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <form onSubmit={save}>
        <h2 className="mb-4 text-base font-semibold text-white">Rename data source</h2>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120}
          className="w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white focus:border-teal-500 focus:outline-none" />
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
        <div className="mt-5 flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200">Cancel</button>
          <button type="submit" disabled={saving || !name.trim() || name.trim() === source.name}
            className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ── Available connector definitions ──────────────────────────────────────────

const AVAILABLE_CONNECTORS = [
  { kind: 'CSV', label: 'CSV / XLSX Upload', description: 'Upload a file manually' },
  { kind: 'GREENHOUSE', label: 'Greenhouse', description: 'Harvest API — API key' },
  { kind: 'GOOGLE_SHEETS', label: 'Google Sheets', description: 'OAuth 2.0' },
  { kind: 'AIRTABLE', label: 'Airtable', description: 'Personal access token' },
  { kind: 'REST_API', label: 'REST API', description: 'Any API that answers with JSON' },
  { kind: 'PUSH_API', label: 'Push API', description: 'Your systems send rows to Koora' },
  { kind: 'BAMBOOHR', label: 'BambooHR', description: 'Subdomain + API key' },
] as const;

type ConnectorKind = (typeof AVAILABLE_CONNECTORS)[number]['kind'];

// ── Page ──────────────────────────────────────────────────────────────────────

// ── Sync schedule (F2.7) ──────────────────────────────────────────────────────

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const selectCls = 'rounded-lg border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-200 disabled:opacity-50';

function SyncSchedule({ source, onSaved }: { source: DataSourceRow; onSaved: (update: Partial<DataSourceRow>) => void }) {
  const dates = useDates();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(update: Partial<{ frequency: DataSourceRow['syncFrequency']; dayOfWeek: number; hour: number }>) {
    const body = {
      frequency: source.syncFrequency,
      dayOfWeek: source.syncDayOfWeek,
      hour: source.syncHour,
      ...update,
    };
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/data-sources/${source.id}/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as Partial<DataSourceRow> & { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not save the schedule.');
      onSaved(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the schedule.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="basis-full space-y-2 border-t border-neutral-800 pt-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
        <span>Sync automatically</span>
        <select
          aria-label="How often"
          className={selectCls}
          value={source.syncFrequency}
          disabled={saving}
          onChange={(e) => void save({ frequency: e.target.value as DataSourceRow['syncFrequency'] })}
        >
          <option value="MANUAL">Never (manual only)</option>
          <option value="DAILY">Every day</option>
          <option value="WEEKLY">Every week</option>
        </select>
        {source.syncFrequency === 'WEEKLY' && (
          <select
            aria-label="Day"
            className={selectCls}
            value={source.syncDayOfWeek}
            disabled={saving}
            onChange={(e) => void save({ dayOfWeek: Number(e.target.value) })}
          >
            {DAYS.map((d, i) => (
              <option key={d} value={i}>
                on {d}
              </option>
            ))}
          </select>
        )}
        {source.syncFrequency !== 'MANUAL' && (
          <select
            aria-label="Hour (UTC)"
            className={selectCls}
            value={source.syncHour}
            disabled={saving}
            onChange={(e) => void save({ hour: Number(e.target.value) })}
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                at {String(h).padStart(2, '0')}:00 UTC
              </option>
            ))}
          </select>
        )}
        {source.syncFrequency !== 'MANUAL' && source.nextSyncAt && (
          <span className="text-neutral-500">
            Next: {dates.dateTime(source.nextSyncAt, 'medium')}
          </span>
        )}
        {error && <span className="text-red-400">{error}</span>}
      </div>
      {source.lastSyncError && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300 ring-1 ring-red-500/30">
          Last sync failed
          {source.syncFailureCount > 1 && ` (${source.syncFailureCount} times in a row)`}
          {source.lastSyncAttemptAt && ` ${timeAgo(source.lastSyncAttemptAt)}`}: {source.lastSyncError}
          {source.lastSyncedAt && ' Dashboards show data from the last successful sync.'}
        </p>
      )}
      {!source.lastSyncError && source.rowsFailed && (
        <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300 ring-1 ring-amber-500/30">
          {source.rowsFailed.failed} of {source.rowsFailed.total} rows could not be imported last time. The others are in Koora.
        </p>
      )}
    </div>
  );
}

export default function DataSourcesPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [sources, setSources] = useState<DataSourceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [modal, setModal] = useState<ConnectorKind | 'disconnect' | 'rename' | 'pushKey' | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<DataSourceRow | null>(null);
  const [syncing, setSyncing] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [pollingIds, setPollingIds] = useState<Set<string>>(new Set());
  const [mappingTarget, setMappingTarget] = useState<string | null>(null);
  const [mappingMode, setMappingMode] = useState<'setup' | 'edit'>('setup');
  // The mapping a change replaced, so it can be put back (F3.5).
  const [mappingUndo, setMappingUndo] = useState<{ dataSourceId: string; name: string; previous: MappingSaved['previous'] } | null>(null);
  const [undoing, setUndoing] = useState(false);
  // How many new sources are being read for the first time, and where that is said, with a way to the dashboard (F6).
  const [reading, setReading] = useState(0);
  const readingRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The ways to connect are far down the page, and this is at its top.
    if (reading > 0) readingRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [reading]);
  const autoOpenedRef = useRef<Set<string>>(new Set());
  // Spreadsheets (or an Airtable base) whose tabs are still to be chosen, and what was chosen on the ones before.
  const [choosing, setChoosing] = useState<{ kind: TableKind; ids: string[]; total: number; chosen: SheetTabsChosen } | null>(null);
  // Connectors matching the systems named in the sign-up wizard (O1).
  const suggested = new Set((searchParams.get('suggested') ?? '').split(',').filter(Boolean));
  const welcome = searchParams.get('welcome') === '1';

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }, []);

  async function fetchSources(): Promise<DataSourceRow[]> {
    try {
      const res = await sessionFetch('/api/data-sources');
      if (res.ok) {
        const data = (await res.json()) as DataSourceRow[];
        setSources(data);
        setLoadFailed(false);
        return data;
      }
      setLoadFailed(true);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
    // The list on screen stays as it was; a failure never reads as no sources (K12).
    return sources;
  }

  // Initial load — also seed polling for a freshly-connected sheet awaiting
  // column detection, and surface toasts from the OAuth callback redirect.
  useEffect(() => {
    void fetchSources().then((data) => {
      const connected = searchParams.get('connected');
      const error = searchParams.get('error');
      if (connected === 'google') {
        // Only sources in this organisation's own list; anything else in the link is ignored.
        const asked = (searchParams.get('choose') ?? '').split(',');
        const ids = data.filter((s) => s.kind === 'GOOGLE_SHEETS' && asked.includes(s.id)).map((s) => s.id);
        if (ids.length > 0) setChoosing({ kind: 'GOOGLE_SHEETS', ids, total: ids.length, chosen: { people: [], datasets: [] } });
        // So a reload does not ask again.
        router.replace('/data-sources');
      }
      if (error) flashToast(`Connection error: ${error}`);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While a column-detection job is in flight, poll until field mappings show
  // up, then prompt the user to confirm them.
  useEffect(() => {
    if (pollingIds.size === 0) return;

    const interval = setInterval(() => {
      void fetchSources().then((data) => {
        setPollingIds((prev) => {
          let changed = false;
          const next = new Set(prev);
          for (const src of data) {
            if (next.has(src.id) && src.fieldMappings.length > 0) {
              next.delete(src.id);
              changed = true;
              // One window at a time: the others wait behind their "Map columns" button.
              if (autoOpenedRef.current.size === 0) {
                autoOpenedRef.current.add(src.id);
                openMapping(src.id, 'setup');
              }
            }
          }
          return changed ? next : prev;
        });
      });
    }, 4000);

    return () => clearInterval(interval);
  }, [pollingIds]);

  async function triggerSync(id: string) {
    setSyncing((s) => new Set(s).add(id));
    try {
      const res = await fetch(`/api/connectors/${id}/sync`, { method: 'POST' });
      if (res.ok) {
        const body = (await res.json()) as { jobName?: string };
        if (body.jobName === 'parse-import') {
          void fetchSources();
          flashToast('Reading the columns again…');
        } else if (body.jobName === 'detect-columns') {
          autoOpenedRef.current.clear();
          setPollingIds((prev) => new Set(prev).add(id));
          flashToast('Detecting columns from your data…');
        } else {
          flashToast('Sync started — results will appear in the import history.');
        }
      } else {
        const body = (await res.json()) as { error?: string };
        flashToast(body.error ?? 'Sync failed to start.');
      }
    } finally {
      setSyncing((s) => { const n = new Set(s); n.delete(id); return n; });
    }
  }

  /** Moves on to the next spreadsheet, or to mapping when every one has been seen. */
  function tabsDone(chosen: SheetTabsChosen = { people: [], datasets: [] }) {
    if (!choosing) return;
    const all = {
      people: [...choosing.chosen.people, ...chosen.people],
      datasets: [...choosing.chosen.datasets, ...chosen.datasets],
      workbook: chosen.workbook ?? choosing.chosen.workbook,
    };
    const ids = choosing.ids.slice(1);
    if (ids.length > 0) {
      setChoosing({ ...choosing, ids, chosen: all });
      return;
    }
    setChoosing(null);
    const total = all.people.length + all.datasets.length;
    if (total === 0) return;
    if (all.workbook) {
      router.push(`/imports/workbook/${all.workbook}`);
      return;
    }
    if (total === 1 && all.datasets[0]) {
      router.push(`/imports/${all.datasets[0].importRunId}/map`);
      return;
    }
    autoOpenedRef.current.clear();
    setPollingIds((prev) => new Set([...prev, ...all.people]));
    void fetchSources();
    flashToast(total === 1 ? 'Detecting columns…' : `${total} sources connected. Map the columns of each one below.`);
  }

  function chooseTables(kind: TableKind, id: string) {
    setChoosing({ kind, ids: [id], total: 1, chosen: { people: [], datasets: [] } });
  }

  function openDisconnect(source: DataSourceRow) {
    setDisconnectTarget(source);
    setModal('disconnect');
  }

  function openRename(source: DataSourceRow) {
    setDisconnectTarget(source);
    setModal('rename');
  }

  function openPushKey(source: DataSourceRow) {
    setDisconnectTarget(source);
    setModal('pushKey');
  }

  function openMapping(id: string, mode: 'setup' | 'edit') {
    setMappingMode(mode);
    setMappingTarget(id);
  }

  /** Puts the previous mapping back, which reads the source again with it. */
  async function undoMapping() {
    if (!mappingUndo) return;
    setUndoing(true);
    try {
      const res = await fetch(`/api/data-sources/${mappingUndo.dataSourceId}/field-mappings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mappings: mappingUndo.previous }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        flashToast(body.error ?? 'Could not restore the previous mapping.');
        return;
      }
      setMappingUndo(null);
      void fetchSources();
      flashToast('Previous mapping restored — re-importing with it.');
    } finally {
      setUndoing(false);
    }
  }

  function closeModal() {
    setModal(null);
    setDisconnectTarget(null);
  }

  function afterConnect() {
    closeModal();
    void fetchSources();
    setReading((n) => n + 1);
  }

  /** An upload goes on to its own page, where its columns are checked. */
  function afterUpload() {
    closeModal();
    void fetchSources();
  }

  function afterDisconnect() {
    closeModal();
    void fetchSources();
    flashToast('Data source deleted.');
  }

  function handleConnectClick(kind: ConnectorKind) {
    setModal(kind);
  }

  return (
    <main className="space-y-10">
      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 rounded-xl bg-neutral-800 px-5 py-3 text-sm text-neutral-200 shadow-xl ring-1 ring-neutral-700">
          {toast}
        </div>
      )}

      {/* Modals */}
      {modal === 'CSV' && <CsvModal onClose={closeModal} onSuccess={afterUpload} />}
      {modal === 'GREENHOUSE' && <GreenhouseModal onClose={closeModal} onSuccess={afterConnect} />}
      {modal === 'BAMBOOHR' && <BambooHRModal onClose={closeModal} onSuccess={afterConnect} />}
      {modal === 'GOOGLE_SHEETS' && <GoogleSheetsModal onClose={closeModal} />}
      {modal === 'AIRTABLE' && (
        <AirtableModal
          onClose={closeModal}
          onConnected={(id) => {
            closeModal();
            void fetchSources();
            chooseTables('AIRTABLE', id);
          }}
        />
      )}
      {modal === 'REST_API' && (
        <Modal onClose={closeModal}>
          <div className="mb-4 flex items-center gap-3">
            <KindBadge kind="REST_API" />
            <h2 className="text-base font-semibold text-white">Connect a REST API</h2>
          </div>
          <RestApiModal
            onClose={closeModal}
            onConnected={(importRunId) => {
              closeModal();
              router.push(`/imports/${importRunId}/map`);
            }}
          />
        </Modal>
      )}
      {(modal === 'PUSH_API' || (modal === 'pushKey' && disconnectTarget)) && (
        <Modal onClose={closeModal}>
          <div className="mb-4 flex items-center gap-3">
            <KindBadge kind="PUSH_API" />
            <h2 className="text-base font-semibold text-white">{modal === 'pushKey' ? 'Make a new key' : 'Set up a push API'}</h2>
          </div>
          <PushApiModal
            source={modal === 'pushKey' && disconnectTarget ? { id: disconnectTarget.id, name: disconnectTarget.name } : undefined}
            onClose={closeModal}
            onIssued={() => void fetchSources()}
          />
        </Modal>
      )}
      {modal === 'disconnect' && disconnectTarget && (
        <DisconnectModal source={disconnectTarget} onClose={closeModal} onConfirm={afterDisconnect} />
      )}
      {modal === 'rename' && disconnectTarget && (
        <RenameModal
          source={disconnectTarget}
          onClose={closeModal}
          onSaved={() => { closeModal(); void fetchSources(); flashToast('Data source renamed.'); }}
        />
      )}
      {choosing && (
        <SheetTabsModal
          key={choosing.ids[0]}
          kind={choosing.kind}
          dataSourceId={choosing.ids[0]!}
          position={choosing.total > 1 ? `${choosing.total - choosing.ids.length + 1} of ${choosing.total}` : undefined}
          workbook={choosing.chosen.workbook ?? (choosing.total > 1 ? true : undefined)}
          onClose={() => tabsDone()}
          onChosen={tabsDone}
        />
      )}
      {mappingTarget && (
        <MappingModal
          dataSourceId={mappingTarget}
          mode={mappingMode}
          onClose={() => setMappingTarget(null)}
          onConfirmed={(saved) => {
            const source = sources.find((s) => s.id === mappingTarget);
            if (mappingMode === 'edit' && saved.previous.length > 0) {
              setMappingUndo({ dataSourceId: mappingTarget, name: source?.name ?? 'this source', previous: saved.previous });
            }
            setMappingTarget(null);
            void fetchSources();
            if (mappingMode === 'edit') flashToast('Mapping saved — re-importing with it.');
            else setReading((n) => n + 1);
          }}
        />
      )}
      {reading > 0 && (
        <div ref={readingRef} role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-teal-500/10 px-4 py-3 text-sm text-teal-100 ring-1 ring-teal-500/30">
          <span>Koora is reading your data now. Your dashboard shows it as soon as it is in.</span>
          <span className="flex items-center gap-3">
            <Link href="/dashboard" className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-500">
              Open the dashboard
            </Link>
            <button onClick={() => setReading(0)} className="text-xs text-teal-200/80 hover:text-teal-100">
              Dismiss
            </button>
          </span>
        </div>
      )}
      {mappingUndo && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-neutral-900 px-4 py-3 text-sm text-neutral-300 ring-1 ring-neutral-800">
          <span>Mapping of {mappingUndo.name} changed. Its data is being read again.</span>
          <span className="flex items-center gap-2">
            <button
              onClick={undoMapping}
              disabled={undoing}
              className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-200 transition hover:border-teal-500 hover:text-teal-400 disabled:opacity-50"
            >
              {undoing ? 'Restoring…' : 'Undo'}
            </button>
            <button onClick={() => setMappingUndo(null)} className="text-xs text-neutral-500 hover:text-neutral-300">
              Dismiss
            </button>
          </span>
        </div>
      )}

      {/* Connected sources */}
      <section className="space-y-4">
        <h2 className="text-xl font-bold text-white">Connected sources</h2>

        {loading && (
          <div className="space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-20 animate-pulse rounded-2xl bg-neutral-900" />
            ))}
          </div>
        )}

        {!loading && loadFailed && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-300 ring-1 ring-red-500/30">
            <span>Couldn&apos;t load your sources.</span>
            <button
              onClick={() => { setLoading(true); void fetchSources(); }}
              className="rounded-lg bg-neutral-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral-700"
            >
              Try again
            </button>
          </div>
        )}

        {!loading && !loadFailed && sources.length === 0 && (
          <div className="rounded-2xl border border-dashed border-neutral-800 p-10 text-center">
            <p className="text-sm text-neutral-500">No data sources connected yet.</p>
            <p className="mt-1 text-xs text-neutral-600">Connect one below to get started.</p>
          </div>
        )}

        {sources.map((src) => {
          const detecting = pollingIds.has(src.id);
          const sheet = src.sheetImport?.state ?? null;
          const pendingSheet = sheet === 'pending';
          const needsMapping =
            (sheet === null || sheet === 'people') &&
            ['GOOGLE_SHEETS', 'AIRTABLE', 'REST_API', 'PUSH_API'].includes(src.kind) &&
            src.fieldMappings.length > 0 &&
            !src.fieldMappings.some((fm) => fm.confirmedByUser);
          // Sources whose columns were mapped by hand can have that mapping changed (F3.5).
          const canEditMapping =
            ['CSV', 'GOOGLE_SHEETS', 'AIRTABLE', 'REST_API', 'PUSH_API'].includes(src.kind) &&
            src.fieldMappings.some((fm) => fm.confirmedByUser) &&
            sheet !== 'dataset';

          // An Airtable base connected without choosing its tables has nothing to sync yet.
          const noTable =
            src.kind === 'AIRTABLE' && src.status === 'PENDING' && !src.lastSyncedAt && !sheet && src.fieldMappings.length === 0;
          // A push API source has nothing to map or import until its first push.
          const noPush = src.kind === 'PUSH_API' && !sheet;

          return (
            <div
              key={src.id}
              className="flex flex-wrap items-center gap-4 rounded-2xl bg-neutral-900 p-5 ring-1 ring-neutral-800"
            >
              <KindBadge kind={src.kind} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-white">{src.name}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                  <StatusBadge status={src.status} />
                  {src.lastSyncedAt && <span>Last synced {timeAgo(src.lastSyncedAt)}</span>}
                  {(src._count.employees > 0 || (!src.datasetName && !sheet)) && (
                    <span>{src._count.employees.toLocaleString()} employees</span>
                  )}
                  {src.datasetName && (
                    <span>{src._count.datasetRows.toLocaleString()} rows in {src.datasetName}</span>
                  )}
                  {sheet === 'failed' && <span className="text-red-400">Its columns could not be read</span>}
                  {noPush && <span>Waiting for the first push</span>}
                  {(needsMapping || pendingSheet) && !detecting && (
                    <span className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-400 ring-1 ring-amber-500/30">
                      Mapping required
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {detecting && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-400">
                    <svg className="h-3.5 w-3.5 animate-spin text-teal-500" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                    </svg>
                    Detecting columns…
                  </span>
                )}
                {!detecting && needsMapping && (
                  <button
                    onClick={() => openMapping(src.id, 'setup')}
                    className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-400 transition hover:bg-amber-500/20"
                  >
                    Map columns →
                  </button>
                )}
                {pendingSheet && (
                  <a
                    href={`/imports/${src.sheetImport!.importRunId}/map`}
                    className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-400 transition hover:bg-amber-500/20"
                  >
                    Map columns →
                  </a>
                )}
                {!detecting && !needsMapping && !pendingSheet && !noTable && !noPush && ['GREENHOUSE', 'BAMBOOHR', 'GOOGLE_SHEETS', 'AIRTABLE', 'REST_API', 'PUSH_API'].includes(src.kind) && (
                  <button
                    onClick={() => triggerSync(src.id)}
                    disabled={syncing.has(src.id)}
                    className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-300 transition hover:border-teal-500 hover:text-teal-400 disabled:opacity-50"
                  >
                    {syncing.has(src.id) ? 'Syncing…' : sheet === 'failed' ? 'Try again' : 'Sync now'}
                  </button>
                )}
                {!detecting && !needsMapping && canEditMapping && (
                  <button
                    onClick={() => openMapping(src.id, 'edit')}
                    disabled={src.fileExpired}
                    title={src.fileExpired ? 'The file was deleted 30 days after its last import. Upload it again to change the mapping.' : undefined}
                    className="rounded-lg border border-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-400 transition hover:border-neutral-600 hover:text-neutral-200 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-neutral-800 disabled:hover:text-neutral-400"
                  >
                    {src.fileExpired ? 'File expired' : 'Edit mapping'}
                  </button>
                )}
                {src.kind === 'PUSH_API' && (
                  <button
                    onClick={() => openPushKey(src)}
                    className="rounded-lg border border-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-400 transition hover:border-neutral-600 hover:text-neutral-200"
                  >
                    New key
                  </button>
                )}
                {(src.kind === 'GOOGLE_SHEETS' || src.kind === 'AIRTABLE') && !detecting && (
                  <button
                    onClick={() => chooseTables(src.kind as TableKind, src.id)}
                    className={
                      noTable
                        ? 'rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-400 transition hover:bg-amber-500/20'
                        : 'rounded-lg border border-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-400 transition hover:border-neutral-600 hover:text-neutral-200'
                    }
                  >
                    {src.kind === 'AIRTABLE' ? 'Choose tables' : 'Choose tabs'}
                  </button>
                )}
                <button
                  onClick={() => openRename(src)}
                  className="rounded-lg border border-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-400 transition hover:border-neutral-600 hover:text-neutral-200"
                >
                  Rename
                </button>
                {src._count.employees > 0 && (
                  <a
                    href={`/api/data-sources/${src.id}/export`}
                    download
                    className="rounded-lg border border-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-400 transition hover:border-teal-500/50 hover:text-teal-400"
                  >
                    Download CSV
                  </a>
                )}
                <button
                  onClick={() => openDisconnect(src)}
                  className="rounded-lg border border-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-500 transition hover:border-red-500/50 hover:text-red-400"
                >
                  Delete
                </button>
              </div>
              {['GREENHOUSE', 'BAMBOOHR', 'GOOGLE_SHEETS', 'AIRTABLE', 'REST_API'].includes(src.kind) && !detecting && !needsMapping && !pendingSheet && !noTable && sheet !== 'failed' && (
                <SyncSchedule
                  source={src}
                  onSaved={(update) =>
                    setSources((list) => list.map((s) => (s.id === src.id ? { ...s, ...update } : s)))
                  }
                />
              )}
            </div>
          );
        })}
      </section>

      <ReadyCards />

      {/* Available connectors */}
      <section className="space-y-4">
        <h2 className="text-xl font-bold text-white">Connect your HR system</h2>
        {welcome && (
          <p className="rounded-xl bg-teal-500/10 px-4 py-3 text-sm text-teal-100 ring-1 ring-teal-500/30">
            Your organisation is ready, with a first dashboard. Connect your data to fill it in
            {suggested.size > 0 ? ': the sources marked Suggested match the systems you told us about.' : '.'}
          </p>
        )}
        <ConnectSystem onConnector={handleConnectClick} onConnected={afterConnect} />
        <h3 className="pt-4 text-sm font-semibold text-neutral-300">All ways to connect</h3>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[...AVAILABLE_CONNECTORS]
            .sort((a, b) => Number(suggested.has(b.kind)) - Number(suggested.has(a.kind)))
            .map((c) => (
            <div
              key={c.kind}
              className="relative flex flex-col gap-4 rounded-2xl bg-neutral-900 p-5 ring-1 ring-neutral-800"
            >
              <div className="flex items-center gap-3">
                <KindBadge kind={c.kind} />
                <div>
                  <p className="text-sm font-semibold text-white">
                    {c.label}
                    {suggested.has(c.kind) && (
                      <span className="ml-2 rounded-full bg-teal-500/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-teal-300">
                        Suggested
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-neutral-500">{c.description}</p>
                </div>
              </div>
              <button
                onClick={() => handleConnectClick(c.kind)}
                className="self-start rounded-full bg-teal-600/20 px-4 py-1.5 text-xs font-semibold text-teal-400 ring-1 ring-teal-500/30 transition hover:bg-teal-600/30 hover:text-teal-300"
              >
                Connect
              </button>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
