import type { AgentEvent } from '@earendil-works/pi-agent-core';

/** The only agent events that reach the browser. Reasoning, prompts and tool arguments never do. */
export type PublicAgentEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_started'; toolCallId: string; name: string }
  /** `proposal`: a draft for the user to act on, which the application validated. Never raw tool output. */
  | { type: 'tool_completed'; toolCallId: string; name: string; isError: boolean; proposal?: unknown }
  | { type: 'settled' }
  /** `stopped`: the user stopped it. `lost`: the process running it went away. */
  | { type: 'interrupted'; reason: 'stopped' | 'lost' }
  | { type: 'error'; code: 'provider_unavailable' | 'deadline' | 'failed'; message: string };

/**
 * Maps an agent event to what the browser may see. Calls to tools outside `knownTools` are refused before they
 * run, and are dropped here too so the browser never shows a tool that does not exist.
 */
export function toPublicEvent(event: AgentEvent, knownTools: ReadonlySet<string>): PublicAgentEvent | null {
  switch (event.type) {
    case 'message_update':
      return event.assistantMessageEvent.type === 'text_delta'
        ? { type: 'text_delta', delta: event.assistantMessageEvent.delta }
        : null;
    case 'tool_execution_start':
      return knownTools.has(event.toolName)
        ? { type: 'tool_started', toolCallId: event.toolCallId, name: event.toolName }
        : null;
    case 'tool_execution_end':
      return knownTools.has(event.toolName)
        ? { type: 'tool_completed', toolCallId: event.toolCallId, name: event.toolName, isError: event.isError }
        : null;
    default:
      return null;
  }
}

export function isTerminal(event: PublicAgentEvent): boolean {
  return event.type === 'settled' || event.type === 'interrupted' || event.type === 'error';
}
