import { Badge } from '@harness/ui/components/badge';
import { Button } from '@harness/ui/components/button';
import { cn } from 'cn';
import { ArrowUpIcon, CheckIcon, LoaderIcon, RotateCcwIcon, SquareIcon, XIcon } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { type ChatMessage, TOOL_LABELS, useChat } from '../lib/chat.ts';
import { useWallet } from '../lib/wallet.tsx';

const SUGGESTIONS = [
  'Which Cardano DEXs hold the most TVL right now?',
  'Show the highest-TVL stablecoin yields on Cardano.',
  'Compare the Cardano lending protocols.',
];

export function ChatPanel({ className }: { className?: string }) {
  const { messages, busy, send, stop, reset } = useChat();
  const { state } = useWallet();
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);

  // Keep the newest message in view as the transcript grows.
  useEffect(() => {
    if (messages.length > 0) end.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  const suggestions =
    state.status === 'connected'
      ? [...SUGGESTIONS.slice(0, 2), `What is in my wallet ${state.stakeAddress ?? state.address}?`]
      : SUGGESTIONS;

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = draft;
    setDraft('');
    void send(text);
  }

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div className="flex-1 overflow-y-auto px-1">
        {messages.length === 0 ? (
          <div className="flex flex-col gap-3 py-6">
            <p className="text-sm text-muted-foreground">
              Ask about Cardano protocols, yields or a wallet's balances. Answers use live research data and say how
              fresh it is. This assistant is read-only and cannot move funds.
            </p>
            {suggestions.map((suggestion) => (
              <Button
                key={suggestion}
                variant="outline"
                className="h-auto justify-start py-2 text-left whitespace-normal"
                onClick={() => void send(suggestion)}
              >
                {suggestion}
              </Button>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-4 py-4">
            {messages.map((message) => (
              <Message key={message.id} message={message} />
            ))}
            <div ref={end} />
          </div>
        )}
      </div>
      <form onSubmit={submit} className="flex items-end gap-2 border-t pt-3">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) submit(event);
          }}
          rows={2}
          maxLength={2_000}
          placeholder="Ask about Cardano DeFi…"
          aria-label="Message"
          className="min-h-10 flex-1 resize-none rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
        />
        {busy ? (
          <Button type="button" size="icon" variant="secondary" aria-label="Stop" onClick={() => void stop()}>
            <SquareIcon />
          </Button>
        ) : (
          <Button type="submit" size="icon" aria-label="Send" disabled={!draft.trim()}>
            <ArrowUpIcon />
          </Button>
        )}
        {messages.length > 0 && !busy ? (
          <Button type="button" size="icon" variant="ghost" aria-label="New conversation" onClick={reset}>
            <RotateCcwIcon />
          </Button>
        ) : null}
      </form>
    </div>
  );
}

function Message({ message }: { message: ChatMessage }) {
  if (message.role === 'user') {
    return (
      <div className="ml-8 self-end rounded-xl bg-primary/15 px-3 py-2 text-sm whitespace-pre-wrap">{message.text}</div>
    );
  }
  return (
    <div className="mr-4 flex flex-col gap-2">
      {message.tools.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {message.tools.map((tool) => (
            <Badge key={tool.id} variant="outline" className="gap-1 font-normal text-muted-foreground">
              {tool.status === 'running' ? (
                <LoaderIcon className="size-3 animate-spin" />
              ) : tool.status === 'done' ? (
                <CheckIcon className="size-3 text-positive" />
              ) : (
                <XIcon className="size-3 text-destructive" />
              )}
              {TOOL_LABELS[tool.name] ?? tool.name}
            </Badge>
          ))}
        </div>
      ) : null}
      {message.text ? <div className="text-sm leading-relaxed whitespace-pre-wrap">{message.text}</div> : null}
      {message.status === 'streaming' && !message.text ? (
        <LoaderIcon className="size-4 animate-spin text-muted-foreground" aria-label="Thinking" />
      ) : null}
      {message.status === 'stopped' ? <p className="text-xs text-muted-foreground">Stopped.</p> : null}
      {message.status === 'error' ? <p className="text-sm text-destructive">{message.error}</p> : null}
    </div>
  );
}
