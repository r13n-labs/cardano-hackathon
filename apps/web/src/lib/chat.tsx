import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError, postJson } from './api.ts';

/** Mirrors the Worker's public agent events. */
type AgentEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_started'; toolCallId: string; name: string }
  | { type: 'tool_completed'; toolCallId: string; name: string; isError: boolean; proposal?: Proposal }
  | { type: 'settled' }
  | { type: 'interrupted'; reason: 'stopped' | 'lost' }
  | { type: 'error'; code: string; message: string };

/** A rule the assistant drafted. It exists only in the chat until the user adds it to their vault. */
export interface AutomationProposal {
  kind: 'automation';
  text: string;
  minGapPct: number;
  tradeAda: number;
  slippagePct: number;
  minProfitAda: number;
  cooldownSec: number;
  currentGapPct: number | null;
  netAdaNow: number | null;
}

/** A trade the assistant priced. Opening it fills in the Trade page, where the user reviews and signs. */
export interface TradeProposal {
  kind: 'trade';
  side: 'buy' | 'sell';
  venue: 'minswap' | 'sundae';
  pay: { symbol: string; amount: string };
  receive: { symbol: string; amount: string } | null;
  limitPrice: string | null;
}

/** Drafts the Worker has validated; see `apps/worker/src/agent/proposals.ts`. */
type Proposal = AutomationProposal | TradeProposal;

interface ToolActivity {
  id: string;
  name: string;
  status: 'running' | 'done' | 'failed';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tools: ToolActivity[];
  proposals: { id: string; proposal: Proposal }[];
  status: 'streaming' | 'done' | 'stopped' | 'error';
  error?: string;
}

export const TOOL_LABELS: Record<string, string> = {
  list_protocols: 'Looking up protocols',
  get_protocol: 'Reading protocol details',
  list_yields: 'Looking up yields',
  list_lending_markets: 'Looking up lending rates',
  get_wallet_balances: 'Reading wallet balances',
  quote_trade: 'Pricing the trade',
  draft_automation: 'Drafting the rule',
};

/** Reconnections in a row, without a new event, before an answer counts as lost. */
const MAX_DROPS = 3;

interface PendingAnswer {
  id: string;
  source?: EventSource;
  stopPath?: string;
}

/** One chat conversation with the assistant: sends turns and streams each answer over server-sent events. */
function useChatState() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const conversation = useRef<string | null>(null);
  const active = useRef<PendingAnswer | null>(null);

  useEffect(() => () => active.current?.source?.close(), []);

  const update = useCallback((id: string, change: (message: ChatMessage) => ChatMessage) => {
    setMessages((current) => current.map((message) => (message.id === id ? change(message) : message)));
  }, []);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || active.current) return;
      const assistantId = crypto.randomUUID();
      const answer: PendingAnswer = { id: assistantId };
      active.current = answer;
      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: 'user', text: trimmed, tools: [], proposals: [], status: 'done' },
        { id: assistantId, role: 'assistant', text: '', tools: [], proposals: [], status: 'streaming' },
      ]);
      setBusy(true);
      try {
        if (!conversation.current) {
          const created = await postJson<{ conversationId: string }>('/api/agent/conversations');
          if (active.current !== answer) return;
          conversation.current = created.conversationId;
        }
        const conversationId = conversation.current;
        const { runId } = await postJson<{ runId: string }>(`/api/agent/conversations/${conversationId}/messages`, {
          messageId: crypto.randomUUID(),
          text: trimmed,
        });
        const path = `/api/agent/conversations/${conversationId}/runs/${runId}`;
        answer.stopPath = `${path}/stop`;
        // Stop may have been pressed while the server was starting the turn.
        if (active.current !== answer) {
          void postJson(answer.stopPath).catch(() => undefined);
          return;
        }
        const source = new EventSource(`${path}/events`);
        answer.source = source;
        const finish = (change: (message: ChatMessage) => ChatMessage) => {
          source.close();
          active.current = null;
          update(assistantId, change);
          setBusy(false);
        };
        let drops = 0;
        source.addEventListener('agent', (raw) => {
          if (active.current !== answer) return;
          const event = parseEvent(raw);
          if (!event) return;
          drops = 0;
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
                proposals: event.proposal
                  ? [...message.proposals, { id: event.toolCallId, proposal: event.proposal }]
                  : message.proposals,
              }));
              break;
            case 'settled':
              finish((message) => ({ ...message, status: 'done' }));
              break;
            case 'interrupted':
              finish((message) =>
                event.reason === 'stopped'
                  ? { ...message, status: 'stopped' }
                  : { ...message, status: 'error', error: 'The answer was interrupted.' },
              );
              break;
            case 'error':
              finish((message) => ({ ...message, status: 'error', error: event.message }));
              break;
          }
        });
        // The stream closes after a terminal event; an error before one means the connection dropped. The browser then
        // reconnects and the Worker resumes after the last event it saw, so only give up once that keeps failing.
        source.onerror = () => {
          if (active.current?.source !== source) return;
          drops += 1;
          if (source.readyState !== EventSource.CLOSED && drops <= MAX_DROPS) return;
          finish((message) => ({ ...message, status: 'error', error: 'The connection was lost.' }));
        };
      } catch (error) {
        if (active.current !== answer) return;
        active.current = null;
        const message = error instanceof ApiError ? error.message : 'The assistant could not be reached.';
        update(assistantId, (current) => ({ ...current, status: 'error', error: message }));
        setBusy(false);
      }
    },
    [update],
  );

  const stop = useCallback(() => {
    const answer = active.current;
    if (!answer) return;
    active.current = null;
    answer.source?.close();
    if (answer.stopPath) void postJson(answer.stopPath).catch(() => undefined);
    update(answer.id, (message) => ({ ...message, status: 'stopped' }));
    setBusy(false);
  }, [update]);

  const reset = useCallback(() => {
    active.current?.source?.close();
    active.current = null;
    conversation.current = null;
    setDraft('');
    setMessages([]);
    setBusy(false);
  }, []);

  return useMemo(
    () => ({ messages, draft, setDraft, busy, send, stop, reset }),
    [messages, draft, busy, send, stop, reset],
  );
}

const ChatContext = createContext<ReturnType<typeof useChatState> | null>(null);

/** Holds the conversation above the pages, so it survives moving between the side panel, the chat page and a card. */
export function ChatProvider({ children }: { children: ReactNode }) {
  return <ChatContext value={useChatState()}>{children}</ChatContext>;
}

export function useChat() {
  const context = useContext(ChatContext);
  if (!context) throw new Error('useChat must be used inside ChatProvider.');
  return context;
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
