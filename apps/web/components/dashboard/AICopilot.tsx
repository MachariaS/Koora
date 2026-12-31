'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { WIDGET_REGISTRY, newWidgetId } from '@/lib/widgets/registry';
import type { WidgetInstance, WidgetConfig } from '@/lib/widgets/registry';
import type { MetricConfig, MetricResult } from '@koora/analytics';
import { summariseItems } from '@koora/agent/layout';
import type { FilterValues } from '@/lib/widgets/query';
import { runAgentRequest, stepLabel, type AgentRunResult, type PendingChanges } from './agentApi';

// ── Types ─────────────────────────────────────────────────────────────────────

interface MetricSuggestion {
  metricConfig: MetricConfig;
  title?: string;
  preview: MetricResult;
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
  pending?: boolean;
  suggestion?: MetricSuggestion;
  /** Agent mode: what the agent is doing, one line per tool call. */
  steps?: string[];
}

type Mode = 'agent' | 'ask' | 'build';

interface Props {
  open: boolean;
  onClose: () => void;
  organisationId: string;
  onAddWidget: (widget: WidgetInstance) => void;
  layoutId: string | null;
  widgets: WidgetInstance[];
  onAgentResult: (result: AgentRunResult) => void;
  /** Changes in the preview, not applied yet: a request carries on from them (D3.1). */
  pending?: PendingChanges;
  /** The card the next request is about. */
  focus?: { id: string; title: string } | null;
  onClearFocus?: () => void;
  /** Goes up each time something on the dashboard asks for a change, which is the agent's job. */
  agentRequests?: number;
  /** The dashboard's dates and filters: Ask answers for what the person is looking at. */
  filters?: FilterValues;
}

// ── Suggested prompts ─────────────────────────────────────────────────────────

const AGENT_SUGGESTIONS = [
  'Show exits by department and location for the last 12 months as a stacked bar',
  'Build a board pack for Q4',
  'What else should I track?',
  'Tidy this dashboard',
  'Why did headcount change in the last 90 days?',
];

const FOCUS_SUGGESTIONS = ['Make it monthly', 'Only full-time staff', 'Show the last 12 months', 'Break it down by location too'];

const ASK_SUGGESTIONS = [
  'What is our current headcount?',
  'Show me hiring by department as a chart',
  'How is our attrition rate trending?',
  'Which department has the most open roles?',
];

const BUILD_SUGGESTIONS = [
  'How many people did we hire from LinkedIn this quarter?',
  'Average offer salary for Engineering roles',
  'Percentage of open roles in Sales',
  'Headcount by location for contractors',
];

// ── Component ─────────────────────────────────────────────────────────────────

export function AICopilot({ open, onClose, organisationId, onAddWidget, layoutId, widgets, onAgentResult, pending: carriedOn, focus, onClearFocus, agentRequests = 0, filters }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [mode, setMode] = useState<Mode>('agent');
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 150);
  }, [open]);

  useEffect(() => {
    if (agentRequests) setMode('agent');
  }, [agentRequests]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    if (open) window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  async function send(text: string) {
    if (!text.trim() || streaming) return;
    const userMsg: Message = { role: 'user', content: text };
    const placeholder: Message = {
      role: 'assistant',
      content: '',
      pending: true,
    };

    // Capture history before adding the new exchange
    const historySnapshot = messages.filter((m) => !m.pending).map(({ role, content }) => ({ role, content }));

    setMessages((prev) => [...prev, userMsg, placeholder]);
    setInput('');
    setStreaming(true);

    try {
      const res = await fetch('/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          conversationHistory: historySnapshot,
          ...(filters ? { view: filters } : {}),
        }),
      });

      if (!res.ok || !res.body) throw new Error('Request failed');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let fullText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });

        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          const raw = line.slice(6).trim();
          try {
            const evt = JSON.parse(raw) as {
              type: string;
              content?: string;
              action?: string;
              widgetType?: string;
              config?: WidgetConfig;
              message?: string;
            };

            if (evt.type === 'chunk' && evt.content) {
              fullText += evt.content;
              setMessages((prev) => {
                const copy = [...prev];
                copy[copy.length - 1] = {
                  role: 'assistant',
                  content: fullText,
                  pending: true,
                };
                return copy;
              });
            } else if (evt.type === 'action' && evt.action === 'add_widget' && evt.widgetType) {
              if (WIDGET_REGISTRY[evt.widgetType]) {
                const def = WIDGET_REGISTRY[evt.widgetType]!;
                onAddWidget({
                  id: newWidgetId(),
                  widgetType: evt.widgetType,
                  x: 0,
                  y: 999,
                  w: def.defaultSize.w,
                  h: def.defaultSize.h,
                  config: evt.config ?? {},
                });
              }
            } else if (evt.type === 'error') {
              fullText = evt.message ?? 'Something went wrong.';
            }
          } catch {
            /* ignore partial / non-JSON lines */
          }
        }
      }

      setMessages((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = { role: 'assistant', content: fullText };
        return copy;
      });
    } catch (err) {
      setMessages((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = {
          role: 'assistant',
          content:
            err instanceof Error && err.message !== 'Request failed'
              ? `Sorry — ${err.message}`
              : 'Sorry, something went wrong. Please try again.',
        };
        return copy;
      });
    } finally {
      setStreaming(false);
    }
  }

  async function sendAgent(text: string) {
    if (!text.trim() || streaming) return;
    const history = messages.filter((m) => !m.pending && m.content).map(({ role, content }) => ({ role, content }));
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: text },
      { role: 'assistant', content: '', pending: true, steps: [] },
    ]);
    setInput('');
    setStreaming(true);

    const update = (patch: Partial<Message>) =>
      setMessages((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = { ...copy[copy.length - 1]!, ...patch };
        return copy;
      });

    const steps: string[] = [];
    try {
      const result = await runAgentRequest({ prompt: text, layoutId, widgets, history, pending: carriedOn, focusWidgetId: focus?.id }, (tool, ok) => {
        steps.push(`${stepLabel(tool)}${ok ? '' : ' (retrying)'}`);
        update({ steps: [...steps] });
      });
      const { version } = result;
      const applied = result.autoApplied?.version.appliedItemIds.length ?? 0;
      const pending = version.pendingItemIds.length;
      const note = [
        applied > 0 &&
          `Applied ${applied} change${applied === 1 ? '' : 's'}; undo from the bar above the dashboard or History.`,
        pending > 0 &&
          (result.autonomy === 'SUGGEST'
            ? `${summariseItems(version.items.filter((i) => version.pendingItemIds.includes(i.id)))}: shown on the dashboard as a suggestion for you to make.`
            : `${summariseItems(version.items.filter((i) => version.pendingItemIds.includes(i.id)))}: review the preview on the dashboard.`),
      ]
        .filter(Boolean)
        .join(' ');
      update({
        content: [result.message, note].filter(Boolean).join('\n\n'),
        pending: false,
        steps,
      });
      onAgentResult(result);
    } catch (err) {
      update({
        content: err instanceof Error ? err.message : 'Sorry, something went wrong. Please try again.',
        pending: false,
        steps,
      });
    } finally {
      setStreaming(false);
    }
  }

  function submit(text: string) {
    if (mode === 'agent') void sendAgent(text);
    else if (mode === 'build') void sendSuggest(text);
    else void send(text);
  }

  async function sendSuggest(text: string) {
    if (!text.trim() || streaming) return;
    const userMsg: Message = { role: 'user', content: text };
    const placeholder: Message = {
      role: 'assistant',
      content: '',
      pending: true,
    };

    setMessages((prev) => [...prev, userMsg, placeholder]);
    setInput('');
    setStreaming(true);

    try {
      const res = await fetch('/api/insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'suggest', prompt: text }),
      });
      const data = (await res.json()) as {
        metricConfig?: MetricConfig;
        title?: string;
        preview?: MetricResult;
        error?: string;
      };

      setMessages((prev) => {
        const copy = [...prev];
        if (!res.ok || !data.metricConfig || !data.preview) {
          copy[copy.length - 1] = {
            role: 'assistant',
            content: data.error ?? 'Sorry, I couldn’t turn that into a metric. Try rephrasing.',
          };
        } else {
          copy[copy.length - 1] = {
            role: 'assistant',
            content: `Here's a card for "${data.title ?? text}":`,
            suggestion: {
              metricConfig: data.metricConfig,
              title: data.title,
              preview: data.preview,
            },
          };
        }
        return copy;
      });
    } catch {
      setMessages((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = {
          role: 'assistant',
          content: 'Sorry, something went wrong. Please try again.',
        };
        return copy;
      });
    } finally {
      setStreaming(false);
    }
  }

  function handleAddSuggestion(suggestion: MetricSuggestion) {
    const def = WIDGET_REGISTRY['custom-card']!;
    onAddWidget({
      id: newWidgetId(),
      widgetType: 'custom-card',
      x: 0,
      y: 999,
      w: def.defaultSize.w,
      h: def.defaultSize.h,
      config: {
        metricConfig: suggestion.metricConfig,
        title: suggestion.title,
      },
    });
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit(input);
    }
  }

  if (!open) return null;

  // On document.body: inside a dashboard card, the grid's transform makes "fixed" mean fixed to the card (K8).
  if (typeof document === 'undefined') return null;
  return createPortal(
    <>
      {/* Overlay */}
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />

      {/* Panel */}
      <div className="fixed right-0 top-0 z-50 flex h-full w-96 max-w-full flex-col bg-neutral-950 shadow-2xl ring-1 ring-neutral-800">
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-neutral-800 px-5 py-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-teal-600">
            <svg className="h-4 w-4 text-white" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 1.5a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM0 8a8 8 0 1116 0A8 8 0 010 8z" />
              <path d="M5 8a1 1 0 011-1h.5V5.5a1.5 1.5 0 013 0V7H10a1 1 0 010 2H9.5v.5a1.5 1.5 0 01-3 0V9H5a1 1 0 01-1-1z" />
            </svg>
          </div>
          <div className="flex-1">
            <p className="text-sm font-semibold text-white">AI Copilot</p>
            <p className="text-xs text-neutral-500">Ask anything about your people data</p>
          </div>
          <button onClick={onClose} className="text-neutral-400 hover:text-neutral-200">
            <svg
              className="h-4 w-4"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <path d="M2 2l8 8M10 2L2 10" />
            </svg>
          </button>
        </div>

        {/* Mode toggle */}
        <div className="flex gap-1 border-b border-neutral-800 px-4 py-2">
          {(['agent', 'ask', 'build'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={[
                'rounded-lg px-3 py-1 text-xs font-medium transition',
                mode === m ? 'bg-teal-600 text-white' : 'text-neutral-500 hover:text-neutral-300',
              ].join(' ')}
            >
              {m === 'agent' ? 'Agent' : m === 'ask' ? 'Ask' : 'Build a metric'}
            </button>
          ))}
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {messages.length === 0 && (
            <div className="space-y-4">
              <p className="text-sm text-neutral-500">
                {mode === 'agent'
                  ? 'Tell the agent what to build or change. You review every change on the dashboard before it is kept.'
                  : mode === 'ask'
                    ? "Ask a question about your organisation's people data, or request a chart."
                    : "Describe a number you want to track — I'll configure a card you can add to your dashboard."}
              </p>
              <div className="space-y-2">
                {(mode === 'agent' ? (focus ? FOCUS_SUGGESTIONS : AGENT_SUGGESTIONS) : mode === 'ask' ? ASK_SUGGESTIONS : BUILD_SUGGESTIONS).map(
                  (s) => (
                    <button
                      key={s}
                      onClick={() => submit(s)}
                      className="block w-full rounded-xl border border-neutral-800 px-3 py-2.5 text-left text-sm text-neutral-400 transition hover:border-neutral-700 hover:text-neutral-200"
                    >
                      {s}
                    </button>
                  ),
                )}
              </div>
            </div>
          )}

          {messages.map((msg, i) => (
            <div key={i} className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
              <div
                className={[
                  'max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
                  msg.role === 'user' ? 'bg-teal-600 text-white' : 'bg-neutral-800 text-neutral-200',
                ].join(' ')}
              >
                {msg.steps && msg.steps.length > 0 && (
                  <ul className="mb-2 space-y-0.5 text-xs text-neutral-400">
                    {msg.steps.map((step, n) => (
                      <li key={n} className="flex items-center gap-1.5">
                        <span className="h-1 w-1 rounded-full bg-teal-500" />
                        {step}
                      </li>
                    ))}
                  </ul>
                )}
                {msg.content ? (
                  <span className="whitespace-pre-line">{msg.content}</span>
                ) : (
                  msg.pending && (
                    <span className="flex gap-1">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-neutral-500 [animation-delay:0ms]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-neutral-500 [animation-delay:150ms]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-neutral-500 [animation-delay:300ms]" />
                    </span>
                  )
                )}

                {msg.suggestion && (
                  <div className="mt-3 rounded-xl border border-neutral-700 bg-neutral-900 p-3">
                    <p className="text-xs font-medium text-neutral-400">{msg.suggestion.title ?? 'Custom Metric'}</p>
                    <p className="mt-1 text-2xl font-bold tracking-tight text-white">
                      {msg.suggestion.preview.formattedValue}
                    </p>
                    <button
                      onClick={() => handleAddSuggestion(msg.suggestion!)}
                      className="mt-3 w-full rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-500"
                    >
                      Add to dashboard
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div className="border-t border-neutral-800 p-4">
          {mode === 'agent' && carriedOn && carriedOn.itemIds.length > 0 && (
            <p className="mb-2 text-xs text-neutral-500">
              Carries on from the {carriedOn.itemIds.length} change{carriedOn.itemIds.length === 1 ? '' : 's'} in the preview.
            </p>
          )}
          {mode === 'agent' && focus && (
            <p className="mb-2 flex items-center gap-1.5 rounded-lg border border-teal-500/30 bg-teal-500/10 px-2 py-1 text-xs text-teal-200">
              <span className="min-w-0 flex-1 truncate">About “{focus.title}”</span>
              <button type="button" onClick={onClearFocus} disabled={streaming} aria-label="Ask about the whole dashboard instead" className="text-teal-300 hover:text-white">
                <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                  <path d="M2 2l8 8M10 2L2 10" />
                </svg>
              </button>
            </p>
          )}
          <div className="flex items-end gap-2 rounded-xl border border-neutral-700 bg-neutral-900 px-3 py-2 focus-within:border-teal-500">
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                mode === 'agent'
                  ? focus
                    ? 'What should change on this card?'
                    : 'What should I build or change?'
                  : mode === 'ask'
                    ? 'Ask a question…'
                    : 'Describe a metric…'
              }
              rows={1}
              className="flex-1 resize-none bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none"
              style={{ maxHeight: '120px' }}
            />
            <button
              onClick={() => submit(input)}
              disabled={!input.trim() || streaming}
              className="mb-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-600 text-white transition hover:bg-teal-500 disabled:opacity-40"
            >
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M6 10V2M2 6l4-4 4 4" />
              </svg>
            </button>
          </div>
          <p className="mt-1.5 text-center text-[10px] text-neutral-600">
            Press Enter to send · Shift+Enter for new line
          </p>
        </div>
      </div>
    </>,
    document.body,
  );
}
