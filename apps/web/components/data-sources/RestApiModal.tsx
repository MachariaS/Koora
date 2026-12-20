'use client';

import { useState } from 'react';

type AuthType = 'none' | 'header' | 'query' | 'bearer' | 'basic';
type PageType = 'none' | 'page' | 'offset' | 'cursor' | 'next';

const inputCls =
  'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white placeholder-neutral-600 focus:border-teal-500 focus:outline-none';

const AUTH_LABELS: Record<AuthType, string> = {
  none: 'None: the API is open',
  header: 'API key in a header',
  query: 'API key in the address',
  bearer: 'Bearer token',
  basic: 'User name and password',
};

const PAGE_LABELS: Record<PageType, string> = {
  none: 'One page: the answer has every row',
  page: 'Page numbers: ?page=1, ?page=2…',
  offset: 'Offset and limit: ?offset=0&limit=100…',
  cursor: 'A cursor in the answer, sent back',
  next: 'A link to the next page',
};

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-neutral-400">{label}</span>
      {children}
      {hint && <span className="block text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

/**
 * Connects any REST API that answers with JSON (D1.3). Koora reads the first
 * page to check the settings, then the rows are mapped on the import page.
 */
export function RestApiModal({ onClose, onConnected }: { onClose: () => void; onConnected: (importRunId: string) => void }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [authType, setAuthType] = useState<AuthType>('none');
  const [keyName, setKeyName] = useState('');
  const [secret, setSecret] = useState('');
  const [username, setUsername] = useState('');
  const [rowsPath, setRowsPath] = useState('');
  const [pageType, setPageType] = useState<PageType>('none');
  const [param, setParam] = useState('page');
  const [sizeParam, setSizeParam] = useState('');
  const [size, setSize] = useState('');
  const [limit, setLimit] = useState('100');
  const [path, setPath] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  function choosePaging(type: PageType) {
    setPageType(type);
    setParam(type === 'offset' ? 'offset' : type === 'cursor' ? 'cursor' : 'page');
    setSizeParam(type === 'offset' ? 'limit' : '');
    setPath('');
  }

  function auth() {
    switch (authType) {
      case 'header':
      case 'query':
        return { type: authType, name: keyName.trim(), value: secret };
      case 'bearer':
        return { type: 'bearer', token: secret };
      case 'basic':
        return { type: 'basic', username: username.trim(), password: secret };
      default:
        return { type: 'none' };
    }
  }

  function pagination() {
    switch (pageType) {
      case 'page':
        return {
          type: 'page',
          param: param.trim(),
          start: 1,
          ...(sizeParam.trim() && Number(size) > 0 ? { sizeParam: sizeParam.trim(), size: Number(size) } : {}),
        };
      case 'offset':
        return { type: 'offset', offsetParam: param.trim(), limitParam: sizeParam.trim(), limit: Number(limit) || 100 };
      case 'cursor':
        return { type: 'cursor', param: param.trim(), cursorPath: path.trim() };
      case 'next':
        return { type: 'next', ...(path.trim() ? { nextPath: path.trim() } : {}) };
      default:
        return { type: 'none' };
    }
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) { setError('Enter the API’s address.'); return; }
    setLoading(true); setError(null); setSuggestions([]);
    try {
      const res = await fetch('/api/connectors/rest-api/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() || undefined, url: url.trim(), auth: auth(), rowsPath: rowsPath.trim(), pagination: pagination() }),
      });
      const body = (await res.json().catch(() => ({}))) as { importRunId?: string; error?: string; suggestions?: string[] };
      if (!res.ok || !body.importRunId) {
        setError(body.error ?? 'Koora could not connect the API.');
        setSuggestions(body.suggestions ?? []);
        return;
      }
      onConnected(body.importRunId);
    } catch {
      setError('Network error.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={connect} className="space-y-4">
      <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
        <p className="text-sm text-neutral-400">
          Koora reads the API now to check these settings, then on the schedule you choose. Only addresses starting with https:// on the public internet work.
        </p>

        <Field label="Address *">
          <input value={url} onChange={(e) => setUrl(e.target.value)} type="url" required placeholder="https://api.example.com/v1/employees" className={inputCls} />
        </Field>
        <Field label="Name" hint="Shown on this page. The API’s site name if left empty.">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Payroll API" className={inputCls} />
        </Field>

        <Field label="Sign-in">
          <select value={authType} onChange={(e) => { setAuthType(e.target.value as AuthType); setSecret(''); }} className={inputCls}>
            {(Object.keys(AUTH_LABELS) as AuthType[]).map((t) => <option key={t} value={t}>{AUTH_LABELS[t]}</option>)}
          </select>
        </Field>
        {(authType === 'header' || authType === 'query') && (
          <div className="grid grid-cols-2 gap-2">
            <Field label={authType === 'header' ? 'Header *' : 'Parameter *'}>
              <input value={keyName} onChange={(e) => setKeyName(e.target.value)} required placeholder={authType === 'header' ? 'X-API-Key' : 'api_key'} className={inputCls} />
            </Field>
            <Field label="Key *">
              <input value={secret} onChange={(e) => setSecret(e.target.value)} required type="password" autoComplete="off" className={inputCls} />
            </Field>
          </div>
        )}
        {authType === 'bearer' && (
          <Field label="Token *">
            <input value={secret} onChange={(e) => setSecret(e.target.value)} required type="password" autoComplete="off" className={inputCls} />
          </Field>
        )}
        {authType === 'basic' && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="User name *">
              <input value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="off" className={inputCls} />
            </Field>
            <Field label="Password">
              <input value={secret} onChange={(e) => setSecret(e.target.value)} type="password" autoComplete="off" className={inputCls} />
            </Field>
          </div>
        )}
        {authType !== 'none' && <p className="text-xs text-neutral-500">Stored encrypted. Koora sends it only to this API’s address.</p>}

        <Field label="Where the rows are" hint="The path to the list in the answer, such as data or results.items. Leave empty if the answer is the list.">
          <input value={rowsPath} onChange={(e) => setRowsPath(e.target.value)} placeholder="data.items" className={`${inputCls} font-mono`} />
        </Field>

        <Field label="Pages">
          <select value={pageType} onChange={(e) => choosePaging(e.target.value as PageType)} className={inputCls}>
            {(Object.keys(PAGE_LABELS) as PageType[]).map((t) => <option key={t} value={t}>{PAGE_LABELS[t]}</option>)}
          </select>
        </Field>
        {pageType === 'page' && (
          <div className="grid grid-cols-3 gap-2">
            <Field label="Page parameter *"><input value={param} onChange={(e) => setParam(e.target.value)} required className={inputCls} /></Field>
            <Field label="Size parameter"><input value={sizeParam} onChange={(e) => setSizeParam(e.target.value)} placeholder="per_page" className={inputCls} /></Field>
            <Field label="Page size"><input value={size} onChange={(e) => setSize(e.target.value)} inputMode="numeric" placeholder="100" className={inputCls} /></Field>
          </div>
        )}
        {pageType === 'offset' && (
          <div className="grid grid-cols-3 gap-2">
            <Field label="Offset parameter *"><input value={param} onChange={(e) => setParam(e.target.value)} required className={inputCls} /></Field>
            <Field label="Limit parameter *"><input value={sizeParam} onChange={(e) => setSizeParam(e.target.value)} required className={inputCls} /></Field>
            <Field label="Rows a page *"><input value={limit} onChange={(e) => setLimit(e.target.value)} required inputMode="numeric" className={inputCls} /></Field>
          </div>
        )}
        {pageType === 'cursor' && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Cursor in the answer *"><input value={path} onChange={(e) => setPath(e.target.value)} required placeholder="meta.next_cursor" className={`${inputCls} font-mono`} /></Field>
            <Field label="Sent back as *"><input value={param} onChange={(e) => setParam(e.target.value)} required className={inputCls} /></Field>
          </div>
        )}
        {pageType === 'next' && (
          <Field label="Next page’s address in the answer" hint="Such as links.next. Leave empty to use the Link header. Koora follows it only on the same site.">
            <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="links.next" className={`${inputCls} font-mono`} />
          </Field>
        )}
      </div>

      {error && (
        <div role="alert" className="space-y-2 text-sm text-red-400">
          <p>{error}</p>
          {suggestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-400">
              <span>Lists found in the answer:</span>
              {suggestions.map((s) => (
                <button
                  key={s || '(top)'}
                  type="button"
                  onClick={() => { setRowsPath(s); setError(null); setSuggestions([]); }}
                  className="rounded-md bg-neutral-800 px-2 py-0.5 font-mono text-teal-300 ring-1 ring-neutral-700 hover:bg-neutral-700"
                >
                  {s || '(the whole answer)'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex gap-2">
        <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200">
          Cancel
        </button>
        <button type="submit" disabled={loading} className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50">
          {loading ? 'Reading the API…' : 'Connect and read'}
        </button>
      </div>
    </form>
  );
}
