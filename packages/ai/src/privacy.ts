import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';

/**
 * AI privacy layer (F1.5).
 *
 * Before a prompt that carries customer data leaves Koora, personal details
 * are swapped for placeholder tokens such as [PERSON_1] or [EMAIL_2]. The
 * model only ever sees the tokens; `restore()` puts the real values back in
 * its reply so the user still reads real names.
 *
 * What gets swapped:
 * - email addresses
 * - phone numbers (9+ digits)
 * - record IDs: UUIDs, cuids, and prefixed codes such as EMP-0042
 * - any person name passed in `names` (full names, plus their single parts
 *   when written with a capital letter)
 *
 * A redactor keeps one token per distinct value, so the same person gets the
 * same token across the whole conversation.
 */

export type TokenKind = 'PERSON' | 'EMAIL' | 'PHONE' | 'ID';

export interface RedactorOptions {
  /** Known person names (employees, candidates) to swap out of free text. */
  names?: Iterable<string | null | undefined>;
}

export interface StreamRestorer {
  /** Feed the next chunk of model output; returns text safe to show now. */
  push(chunk: string): string;
  /** Returns whatever is still held back at the end of the stream. */
  flush(): string;
}

export interface Redactor {
  redact(text: string): string;
  /** Swaps a whole value for one token of the given kind, whatever it looks like. */
  redactAs(kind: TokenKind, value: string): string;
  redactMessages(messages: ChatCompletionMessageParam[]): ChatCompletionMessageParam[];
  restore(text: string): string;
  streamRestorer(): StreamRestorer;
  /** Number of distinct values swapped so far. */
  readonly size: number;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const IS_EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const CUID_RE = /\bc[a-z0-9]{24}\b/g;
const CODE_ID_RE = /\b[A-Z]{2,6}[-_]?\d{3,}\b/g;
// Optional +country code, then digit groups split by spaces, dots, dashes or brackets.
const PHONE_RE = /(?<![\w-])\+?\(?\d[\d\s().-]{7,}\d(?![\w-])/g;
const TOKEN_RE = /\[(PERSON|EMAIL|PHONE|ID)_\d+\]/g;
const MIN_PHONE_DIGITS = 9;
const MIN_NAME_PART_LENGTH = 3;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isIsoDateLike(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}/.test(s.trim());
}

/** A phone has a +, separators, or a leading 0; a bare digit run like 125000000 is a number. */
function looksLikePhone(match: string): boolean {
  const m = match.trim();
  if (m.replace(/\D/g, '').length < MIN_PHONE_DIGITS || isIsoDateLike(m)) return false;
  return m.startsWith('+') || /[\s()-]/.test(m) || /^0\d+$/.test(m);
}

export function createRedactor(options: RedactorOptions = {}): Redactor {
  const valueToToken = new Map<string, string>();
  const tokenToValue = new Map<string, string>();
  const counters: Record<TokenKind, number> = { PERSON: 0, EMAIL: 0, PHONE: 0, ID: 0 };

  const tokenFor = (kind: TokenKind, value: string): string => {
    const key = `${kind}:${kind === 'EMAIL' ? value.toLowerCase() : value}`;
    const existing = valueToToken.get(key);
    if (existing) return existing;
    counters[kind] += 1;
    const token = `[${kind}_${counters[kind]}]`;
    valueToToken.set(key, token);
    tokenToValue.set(token, value);
    return token;
  };

  // Full names match case-insensitively; single name parts only when capitalised,
  // so "mark the date" is left alone while "Mark" is swapped.
  const fullNames = new Set<string>();
  const nameParts = new Set<string>();
  for (const raw of options.names ?? []) {
    const name = raw?.trim().replace(/\s+/g, ' ');
    if (!name) continue;
    fullNames.add(name);
    for (const part of name.split(' ')) {
      if (part.length >= MIN_NAME_PART_LENGTH && /^\p{Lu}/u.test(part)) nameParts.add(part);
    }
  }
  const fullNameRe = fullNames.size
    ? new RegExp(
        `(?<![\\p{L}\\p{N}])(?:${[...fullNames]
          .sort((a, b) => b.length - a.length)
          .map((n) => escapeRegExp(n).replace(/ /g, '\\s+'))
          .join('|')})(?![\\p{L}\\p{N}])`,
        'giu',
      )
    : null;
  const namePartRe = nameParts.size
    ? new RegExp(
        `(?<![\\p{L}\\p{N}\\[_])(?:${[...nameParts]
          .sort((a, b) => b.length - a.length)
          .map(escapeRegExp)
          .join('|')})(?![\\p{L}\\p{N}])`,
        'gu',
      )
    : null;
  // Map each full name (any case) back to its canonical spelling so one person = one token.
  const canonicalName = new Map([...fullNames].map((n) => [n.toLowerCase(), n]));

  const redact = (text: string): string => {
    if (!text) return text;
    let out = text.replace(EMAIL_RE, (m) => tokenFor('EMAIL', m));
    out = out.replace(UUID_RE, (m) => tokenFor('ID', m));
    out = out.replace(CUID_RE, (m) => tokenFor('ID', m));
    out = out.replace(CODE_ID_RE, (m) => tokenFor('ID', m));
    out = out.replace(PHONE_RE, (m) => (looksLikePhone(m) ? tokenFor('PHONE', m.trim()) : m));
    if (fullNameRe) {
      out = out.replace(fullNameRe, (m) => {
        const canonical = canonicalName.get(m.replace(/\s+/g, ' ').toLowerCase()) ?? m;
        return tokenFor('PERSON', canonical);
      });
    }
    if (namePartRe) out = out.replace(namePartRe, (m) => tokenFor('PERSON', m));
    return out;
  };

  const restore = (text: string): string =>
    text ? text.replace(TOKEN_RE, (m) => tokenToValue.get(m) ?? m) : text;

  return {
    redact,
    redactAs: (kind, value) => (value.trim() ? tokenFor(kind, value.trim()) : value),
    redactMessages: (messages) =>
      messages.map((m) =>
        typeof m.content === 'string' ? ({ ...m, content: redact(m.content) } as ChatCompletionMessageParam) : m,
      ),
    restore,
    streamRestorer: () => {
      let pending = '';
      return {
        push(chunk) {
          pending += chunk;
          // Hold back a trailing "[..." that could be the start of a token split across chunks.
          const open = pending.lastIndexOf('[');
          if (open !== -1 && !pending.includes(']', open) && pending.length - open <= 16) {
            const ready = pending.slice(0, open);
            pending = pending.slice(open);
            return restore(ready);
          }
          const ready = pending;
          pending = '';
          return restore(ready);
        },
        flush() {
          const rest = pending;
          pending = '';
          return restore(rest);
        },
      };
    },
    get size() {
      return tokenToValue.size;
    },
  };
}

// ── Sample values (column mapping) ────────────────────────────────────────────

const NAME_COLUMN_RE = /(^|[^a-z])(name|first|last|surname|given|forename|full_?name|employee|candidate|manager|person|contact)([^a-z]|$)/i;
const KEY_COLUMN_RE = /(^|_)(id|ids|key|email|mail|phone|mobile|tel|date|dt|no|num|number|count)(_|$)/i;
const SAFE_COLUMN_RE = /(dept|department|team|division|unit|location|city|country|office|site|region|title|role|position|job|level|grade|band|status|type|gender|currency|nationality)/i;
const PERSON_NAME_RE = /^\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){1,3}$/u;

/** True when a value is shaped like "Firstname Lastname". */
export function looksLikePersonName(value: string): boolean {
  return PERSON_NAME_RE.test(value.trim());
}

/**
 * Redacts the sample values of one source column before they go to the model.
 * A column whose name says it holds people (name, employee, manager...) has
 * every sample swapped; a column whose name says it holds a category
 * (department, location, title...) keeps values that are not emails, phones or
 * IDs; any other column also has name-shaped values swapped.
 */
export function redactSampleValues(redactor: Redactor, columnName: string, samples: string[]): string[] {
  const normalised = columnName.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/[\s.-]+/g, '_');
  const isSafeColumn = SAFE_COLUMN_RE.test(normalised);
  const isNameColumn =
    NAME_COLUMN_RE.test(normalised) && !isSafeColumn && !KEY_COLUMN_RE.test(normalised);
  return samples.map((raw) => {
    const value = raw ?? '';
    if (!value.trim()) return value;
    if (isNameColumn && !IS_EMAIL_RE.test(value.trim())) return redactor.redactAs('PERSON', value);
    const redacted = redactor.redact(value);
    if (redacted !== value || isSafeColumn) return redacted;
    return looksLikePersonName(value) ? redactor.redactAs('PERSON', value) : value;
  });
}

// ── Prompt logging ────────────────────────────────────────────────────────────

/**
 * Logs the exact prompt sent to a provider when AI_LOG_PROMPTS=true. Callers
 * pass the messages after redaction, so the log shows what left Koora.
 */
export function logPrompt(source: string, provider: string, messages: ChatCompletionMessageParam[]): void {
  if (process.env.AI_LOG_PROMPTS !== 'true') return;
  console.info(`[ai/prompt] source=${source} provider=${provider}`, JSON.stringify(messages));
}
