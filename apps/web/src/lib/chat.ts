import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, postJson } from './api.ts';

/** Mirrors the Worker's public agent events. */
type AgentEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_started'; toolCallId: string; name: string }
  | { type: 'tool_completed'; toolCallId: string; name: string; isError: boolean }
  | { type: 'settled' }
  | { type: 'interrupted'; reason: 'stopped' | 'lost' }
  | { type: 'error'; code: string; message: string };

export interface ToolActivity {
  id: string;
  name: string;
  status: 'running' | 'done' | 'failed';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tools: ToolActivity[];
  status: 'streaming' | 'done' | 'stopped' | 'error';
  error?: string;
}

export const TOOL_LABELS: Record<string, string> = {
  list_protocols: 'Looking up protocols',
  get_protocol: 'Reading protocol details',
  list_yields: 'Looking up yields',
  get_wallet_balances: 'Reading wallet balances',
};

/** One chat conversation with the assistant: sends turns and streams each answer over server-sent events. */
export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const conversation = useRef<string | null>(null);
  const active = useRef<{ runId: string; source: EventSource } | null>(null);

  useEffect(() => () => active.current?.source.close(), []);

  const update = useCallback((id: string, change: (message: ChatMessage) => ChatMessage) => {
    setMessages((current) => current.map((message) => (message.id === id ? change(message) : message)));
  }, []);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || busy) return;
      const assistantId = crypto.randomUUID();
      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: 'user', text: trimmed, tools: [], status: 'done' },
        { id: assistantId, role: 'assistant', text: '', tools: [], status: 'streaming' },
      ]);
      setBusy(true);
      try {
        if (!conversation.current) {
          const created = await postJson<{ conversationId: string }>('/api/agent/conversations');
          conversation.current = created.conversationId;
        }
        const conversationId = conversation.current;
        const { runId } = await postJson<{ runId: string }>(`/api/agent/conversations/${conversationId}/messages`, {
          messageId: crypto.randomUUID(),
          text: trimmed,
        });
        const source = new EventSource(`/api/agent/conversations/${conversationId}/runs/${runId}/events`);
        active.current = { runId, source };
        const finish = (change: (message: ChatMessage) => ChatMessage) => {
          source.close();
          active.current = null;
          update(assistantId, change);
          setBusy(false);
        };
        source.addEventListener('agent', (raw) => {
          const event = parseEvent(raw);
          if (!event) return;
          switch (event.type) {
            case 'text_delta':
              update(assistantId, (message) => ({ ...message, text: message.text + event.delta }));
              break;
            case 'tool_started':
              update(assistantId, (message) => ({
                ...message,
                tools: [...message.tools, { id: event.toolCallId, name: event.name, status: 'running' }],
              }));
              break;
            case 'tool_completed':
              update(assistantId, (message) => ({
                ...message,
                tools: message.tools.map((tool) =>
                  tool.id === event.toolCallId ? { ...tool, status: event.isError ? 'failed' : 'done' } : tool,
                ),
              }));
              break;
            case 'settled':
              finish((message) => ({ ...message, status: 'done' }));
              break;
            case 'interrupted':
              finish((message) => ({ ...message, status: 'stopped' }));
              break;
            case 'error':
              finish((message) => ({ ...message, status: 'error', error: event.message }));
              break;
          }
        });
        // The stream closes after a terminal event; an error before one means the connection was lost.
        source.onerror = () => {
          if (active.current?.source === source) {
            finish((message) => ({ ...message, status: 'error', error: 'The connection was lost.' }));
          }
        };
      } catch (error) {
        const message = error instanceof ApiError ? error.message : 'The assistant could not be reached.';
        update(assistantId, (current) => ({ ...current, status: 'error', error: message }));
        setBusy(false);
      }
    },
    [busy, update],
  );

  const stop = useCallback(async () => {
    const run = active.current;
    if (!run || !conversation.current) return;
    await postJson(`/api/agent/conversations/${conversation.current}/runs/${run.runId}/stop`).catch(() => undefined);
  }, []);

  const reset = useCallback(() => {
    active.current?.source.close();
    active.current = null;
    conversation.current = null;
    setMessages([]);
    setBusy(false);
  }, []);

  return { messages, busy, send, stop, reset };
}

function parseEvent(raw: Event): AgentEvent | null {
  if (!(raw instanceof MessageEvent) || typeof raw.data !== 'string') return null;
  try {
    const value: unknown = JSON.parse(raw.data);
    return typeof value === 'object' && value !== null && 'type' in value ? (value as AgentEvent) : null;
  } catch {
    return null;
  }
}
