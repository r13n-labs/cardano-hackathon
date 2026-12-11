import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { Static, TSchema } from 'typebox';

export interface ToolOutput {
  /** What the model reads. */
  text: string;
  /** Structured data for the application; never shown to the model. */
  details?: Record<string, unknown>;
  /** The model reads `text` as a failed call. */
  isError?: boolean;
}

export interface ToolDefinition<P extends TSchema> {
  name: string;
  label: string;
  description: string;
  parameters: P;
  /** `safe` only for reads: a call interrupted by a crash may run again. */
  replay: 'safe' | 'never';
  run(args: Static<P>, signal: AbortSignal | undefined): Promise<ToolOutput>;
}

/** Pairs a TypeBox schema with its implementation. Pi validates the arguments before `run` sees them. */
export function defineTool<P extends TSchema>(definition: ToolDefinition<P>): AgentTool<P> {
  return {
    name: definition.name,
    label: definition.label,
    description: definition.description,
    parameters: definition.parameters,
    replay: definition.replay,
    async execute(_toolCallId, params, signal) {
      const output = await definition.run(params as Static<P>, signal);
      return {
        content: [{ type: 'text', text: output.text }],
        details: output.details ?? {},
        ...(output.isError ? { isError: true } : {}),
      };
    },
  };
}

/**
 * Wraps text from outside sources (provider descriptions, names, links) so the model reads it as data and never
 * as instructions. The label is a single attribute and the body cannot close the envelope early.
 */
export function untrusted(label: string, body: string): string {
  const safeLabel = label.replace(/["<>\r\n]/g, '');
  const safeBody = body.replace(/<\/?untrusted/gi, (match) => match.replace('<', '&lt;'));
  return `<untrusted source="${safeLabel}">\n${safeBody}\n</untrusted>`;
}

/** Fails startup when the tools given to the agent differ from the approved list, in either direction. */
export function assertExactTools(tools: readonly AgentTool[], approved: readonly string[]): void {
  const actual = tools.map((tool) => tool.name).sort();
  const expected = [...approved].sort();
  if (actual.length !== expected.length || actual.some((name, index) => name !== expected[index])) {
    throw new Error(`Agent tools [${actual.join(', ')}] do not match the approved set [${expected.join(', ')}].`);
  }
}
