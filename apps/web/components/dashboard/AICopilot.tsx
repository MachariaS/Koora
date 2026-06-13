'use client';

import { useEffect, useRef, useState } from 'react';
import { WIDGET_REGISTRY, newWidgetId } from '@/lib/widgets/registry';
import type { WidgetInstance, WidgetConfig } from '@/lib/widgets/registry';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Message {
  role: 'user' | 'assistant';
  content: string;
  pending?: boolean;
}

interface AddWidgetAction {
  action: 'add_widget';
  widgetType: string;
  config?: WidgetConfig;
}

interface Props {
  open: boolean;
  onClose: () => void;
  organisationId: string;
  onAddWidget: (widget: WidgetInstance) => void;
}

// ── Suggested prompts ─────────────────────────────────────────────────────────

const SUGGESTIONS = [
  'What is our current headcount?',
  'Show me hiring by department as a chart',
  'How is our attrition rate trending?',
  'Which department has the most open roles?',
];

// ── Component ─────────────────────────────────────────────────────────────────

export function AICopilot({ open, onClose, organisationId, onAddWidget }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 150);
  }, [open]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    function handler(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); }
    if (open) window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  async function send(text: string) {
    if (!text.trim() || streaming) return;
    const userMsg: Message = { role: 'user', content: text };
    const placeholder: Message = { role: 'assistant', content: '', pending: true };

    // Capture history before adding the new exchange
    const historySnapshot = messages
      .filter((m) => !m.pending)
      .map(({ role, content }) => ({ role, content }));

    setMessages((prev) => [...prev, userMsg, placeholder]);
    setInput('');
    setStreaming(true);

    try {
      const res = await fetch('/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, conversationHistory: historySnapshot }),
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
            const evt = JSON.parse(raw) as { type: string; content?: string; action?: string; widgetType?: string; config?: WidgetConfig; message?: string };

            if (evt.type === 'chunk' && evt.content) {
              fullText += evt.content;
              setMessages((prev) => {
                const copy = [...prev];
                copy[copy.length - 1] = { role: 'assistant', content: fullText, pending: true };
                return copy;
              });
            } else if (evt.type === 'action' && evt.action === 'add_widget' && evt.widgetType) {
              if (WIDGET_REGISTRY[evt.widgetType]) {
                const def = WIDGET_REGISTRY[evt.widgetType]!;
                onAddWidget({
                  id: newWidgetId(),
                  widgetType: evt.widgetType,
                  x: 0, y: 999,
                  w: def.defaultSize.w, h: def.defaultSize.h,
                  config: evt.config ?? {},
                });
              }
            } else if (evt.type === 'error') {
              fullText = evt.message ?? 'Something went wrong.';
            }
          } catch { /* ignore partial / non-JSON lines */ }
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
          content: err instanceof Error && err.message !== 'Request failed'
            ? `Sorry — ${err.message}`
            : 'Sorry, something went wrong. Please try again.',
        };
        return copy;
      });
    } finally {
      setStreaming(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  }

  if (!open) return null;

  return (
    <>
      {/* Overlay */}
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />

      {/* Panel */}
      <div className="fixed right-0 top-0 z-50 flex h-full w-96 flex-col bg-neutral-950 shadow-2xl ring-1 ring-neutral-800">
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
            <svg className="h-4 w-4" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M2 2l8 8M10 2L2 10" />
            </svg>
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {messages.length === 0 && (
            <div className="space-y-4">
              <p className="text-sm text-neutral-500">
                Ask a question about your organisation&apos;s people data, or request a chart.
              </p>
              <div className="space-y-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    onClick={() => void send(s)}
                    className="block w-full rounded-xl border border-neutral-800 px-3 py-2.5 text-left text-sm text-neutral-400 transition hover:border-neutral-700 hover:text-neutral-200"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg, i) => (
            <div key={i} className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
              <div
                className={[
                  'max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
                  msg.role === 'user'
                    ? 'bg-teal-600 text-white'
                    : 'bg-neutral-800 text-neutral-200',
                ].join(' ')}
              >
                {msg.content || (msg.pending && (
                  <span className="flex gap-1">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-neutral-500 [animation-delay:0ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-neutral-500 [animation-delay:150ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-neutral-500 [animation-delay:300ms]" />
                  </span>
                ))}
              </div>
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div className="border-t border-neutral-800 p-4">
          <div className="flex items-end gap-2 rounded-xl border border-neutral-700 bg-neutral-900 px-3 py-2 focus-within:border-teal-500">
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask a question…"
              rows={1}
              className="flex-1 resize-none bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none"
              style={{ maxHeight: '120px' }}
            />
            <button
              onClick={() => void send(input)}
              disabled={!input.trim() || streaming}
              className="mb-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-600 text-white transition hover:bg-teal-500 disabled:opacity-40"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 10V2M2 6l4-4 4 4" />
              </svg>
            </button>
          </div>
          <p className="mt-1.5 text-center text-[10px] text-neutral-600">
            Press Enter to send · Shift+Enter for new line
          </p>
        </div>
      </div>
    </>
  );
}
