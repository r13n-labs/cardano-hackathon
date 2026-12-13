import { Button } from '@ch/ui/components/button';
import { cn } from 'cn';
import { ArrowRightIcon, ArrowUpIcon, LoaderIcon, LockIcon, RotateCcwIcon, SquareIcon } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { type ChatMessage, TOOL_LABELS, useChat } from '../lib/chat.tsx';
import { useWallet } from '../lib/wallet.tsx';
import { ProposalCard } from './proposal-card.tsx';

const SUGGESTIONS = [
  'Draft a rule to trade 15 ADA when tUSD prices differ by at least 1%.',
  'How much tUSD would I get for 20 ADA?',
  'Where can I lend ADA, and at what rate?',
  'Which Cardano exchanges hold the most value?',
];

export function ChatPanel({ className }: { className?: string }) {
  const { messages, draft, setDraft, busy, send, stop, reset } = useChat();
  const { state } = useWallet();
  const input = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  // Only scroll the conversation, and leave the reader in place if they scrolled up.
  useEffect(() => {
    const panel = transcript.current;
    if (panel && messages.length > 0 && follow.current) panel.scrollTop = panel.scrollHeight;
  }, [messages]);

  // A draft grows again after its vault and rule checks resolve.
  useEffect(() => {
    const panel = transcript.current;
    const content = panel?.firstElementChild;
    if (!panel || !content || !messages.length) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) panel.scrollTop = panel.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [messages.length]);

  const last = messages.at(-1);
  const previous = messages.at(-2);
  const retryText = last?.status === 'error' && previous?.role === 'user' ? previous.text : null;

  const suggestions =
    state.status === 'connected'
      ? [...SUGGESTIONS.slice(0, 3), `What is in my wallet ${state.stakeAddress ?? state.address}?`]
      : SUGGESTIONS;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || busy) return;
    const text = draft;
    follow.current = true;
    setDraft('');
    void send(text);
  }

  return (
    <div className={cn('flex min-h-0 flex-col gap-3', className)}>
      <div
        ref={transcript}
        className="min-h-0 flex-1 overflow-y-auto p-1 wrap-anywhere"
        onScroll={(event) => {
          const panel = event.currentTarget;
          follow.current = panel.scrollHeight - panel.clientHeight - panel.scrollTop < 48;
        }}
      >
        {messages.length === 0 ? (
          <div className="flex flex-col gap-2 pb-2">
            <p className="mb-3 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
              Explore Cardano markets, price a swap or draft an automation. You choose which rules to enable and which
              trades to sign.
            </p>
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => {
                  follow.current = true;
                  void send(suggestion);
                }}
                className="group/suggestion flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-left text-sm transition-[transform,background-color,border-color] duration-150 ease-out hover:-translate-y-px hover:border-[#1b1a1733] hover:bg-[#fbfaf6] active:translate-y-0"
              >
                <span className="min-w-0 break-words">{suggestion}</span>
                <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-colors group-hover/suggestion:text-link" />
              </button>
            ))}
          </div>
        ) : (
          <div role="log" aria-label="Conversation" className="flex flex-col gap-4 pb-2">
            {messages.map((message) => (
              <Message key={message.id} message={message} />
            ))}
            {retryText && !draft ? (
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => {
                  setDraft(retryText);
                  input.current?.focus();
                }}
              >
                <RotateCcwIcon />
                Edit and retry
              </Button>
            ) : null}
          </div>
        )}
      </div>
      <form
        onSubmit={submit}
        className="flex shrink-0 flex-col gap-2 rounded-2xl bg-card p-3 ring-1 ring-border transition-shadow focus-within:ring-2 focus-within:ring-link/70"
      >
        <div className="flex items-center gap-2">
          <span className="tag h-6 whitespace-nowrap">
            <LockIcon className="size-3" />
            Drafts only
          </span>
          {messages.length > 0 && !busy ? (
            <Button type="button" size="xs" variant="ghost" className="ml-auto text-muted-foreground" onClick={reset}>
              <RotateCcwIcon />
              New chat
            </Button>
          ) : null}
        </div>
        <div className="flex items-end gap-2">
          <textarea
            ref={input}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
            }}
            rows={2}
            maxLength={2_000}
            placeholder="Ask about Cardano DeFi"
            aria-label="Message"
            className="min-h-11 min-w-0 flex-1 resize-none bg-transparent px-1 py-2 text-base md:text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
          />
          {busy ? (
            <Button type="button" size="icon-lg" variant="secondary" aria-label="Stop" onClick={stop}>
              <SquareIcon />
            </Button>
          ) : (
            <Button type="submit" size="icon-lg" aria-label="Send" disabled={!draft.trim()}>
              <ArrowUpIcon />
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

function Message({ message }: { message: ChatMessage }) {
  if (message.role === 'user') {
    return (
      <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap text-primary-foreground">
        {message.text}
      </div>
    );
  }
  return (
    <div className="mr-auto flex w-full max-w-[min(100%,72ch)] flex-col gap-3 rounded-2xl rounded-bl-md bg-card px-3 py-4 ring-1 ring-border sm:px-5">
      {message.tools.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {message.tools.map((tool) => (
            <li
              key={tool.id}
              className="inline-flex h-6 items-center gap-2 rounded-md border bg-background/60 px-2 text-xs text-muted-foreground"
            >
              <span
                className={cn(
                  'size-1.5 shrink-0',
                  tool.status === 'running' ? 'bg-warning-dot' : tool.status === 'done' ? 'bg-positive' : 'bg-negative',
                )}
              />
              {TOOL_LABELS[tool.name] ?? tool.name}
              {tool.status === 'failed' ? ' · Failed' : null}
            </li>
          ))}
        </ul>
      ) : null}
      {message.text ? (
        <div className="text-sm leading-relaxed whitespace-pre-wrap">{withBold(message.text)}</div>
      ) : null}
      {message.proposals.map(({ id, proposal }) => (
        <ProposalCard key={id} proposal={proposal} />
      ))}
      {message.status === 'streaming' && !message.text ? <Thinking /> : null}
      {message.status === 'stopped' ? <p className="text-xs text-muted-foreground">Stopped</p> : null}
      {message.status === 'error' ? (
        <p role="alert" className="text-sm text-destructive">
          {message.error}
        </p>
      ) : null}
    </div>
  );
}

/** Models asked for plain text still reach for `**bold**`. Only that is honoured; everything else stays plain text. */
function withBold(text: string) {
  return text.split(/\*\*([^*\n]+)\*\*/g).map((part, index) =>
    // Odd parts are the captured bold runs. Text only ever grows at the end, so positions are stable keys.
    index % 2 === 1 ? (
      <strong key={index} className="font-medium">
        {part}
      </strong>
    ) : (
      part
    ),
  );
}

function Thinking() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
      <LoaderIcon className="size-3.5 animate-spin" />
      Thinking {seconds} sec
    </p>
  );
}
