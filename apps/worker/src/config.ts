import type { JsonValue, ModelChoice, ScriptStep } from '@ch/agent-runtime/models';
import { type CardanoNetwork, CardanoNetworkSchema } from '@ch/domain/network';
import { z } from 'zod';

export interface Config {
  network: CardanoNetwork;
  koiosToken: string | undefined;
  /** Blockfrost-compatible indexer of a local devnet, used only when the network is `devnet`. */
  devnetIndexerUrl: string | undefined;
}

export interface AgentConfig {
  /** Null when no model is configured: chat reports itself unavailable rather than failing at random. */
  model: ModelChoice | null;
  guestTurnsPer15Min: number;
  maxActiveRuns: number;
}

/** Configuration is invalid. Holds the variable names for logs; user-facing errors never include them. */
export class ConfigError extends Error {
  override name = 'ConfigError';
  readonly keys: string[];

  constructor(keys: string[]) {
    super(`Invalid configuration: ${keys.join(', ')}`);
    this.keys = keys;
  }
}

const optionalText = z
  .string()
  .optional()
  .transform((value) => (value?.trim() ? value.trim() : undefined));

const ConfigSchema = z.object({
  CARDANO_NETWORK: CardanoNetworkSchema,
  KOIOS_API_TOKEN: optionalText,
  DEVNET_INDEXER_URL: optionalText.pipe(z.url().optional()),
});

const positiveInt = z
  .string()
  .regex(/^[1-9]\d{0,5}$/)
  .transform(Number);

const JsonSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(JsonSchema), z.record(z.string(), JsonSchema)]),
);

const ScriptStepSchema: z.ZodType<ScriptStep> = z.union([
  z.strictObject({ text: z.string() }),
  z.strictObject({ toolCall: z.strictObject({ name: z.string(), args: z.record(z.string(), JsonSchema) }) }),
]);

const AgentSchema = z.object({
  PI_PROVIDER: z.enum(['openrouter', 'faux']),
  PI_MODEL_ID: z.string().min(1),
  PI_FAUX_SCRIPT: optionalText,
  OPENROUTER_API_KEY: optionalText,
  AGENT_GUEST_TURNS_PER_15_MIN: positiveInt,
  AGENT_MAX_ACTIVE_RUNS: positiveInt,
});

export function decodeConfig(env: unknown): Config {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) throw new ConfigError(issueKeys(parsed.error));
  return {
    network: parsed.data.CARDANO_NETWORK,
    koiosToken: parsed.data.KOIOS_API_TOKEN,
    devnetIndexerUrl: parsed.data.DEVNET_INDEXER_URL,
  };
}

const KeeperSchema = z.object({ AGENT_SIGNING_KEY: z.string().regex(/^[0-9a-f]{64}$/) });

/** The vault agent's own key: preprod only, and useless beyond what each vault's on-chain rules allow. */
export function decodeKeeperConfig(env: unknown): { signingKey: string } {
  const parsed = KeeperSchema.safeParse(env);
  if (!parsed.success) throw new ConfigError(issueKeys(parsed.error));
  return { signingKey: parsed.data.AGENT_SIGNING_KEY };
}

export function decodeAgentConfig(env: unknown): AgentConfig {
  const parsed = AgentSchema.safeParse(env);
  if (!parsed.success) throw new ConfigError(issueKeys(parsed.error));
  const values = parsed.data;
  return {
    model: modelChoice(values),
    guestTurnsPer15Min: values.AGENT_GUEST_TURNS_PER_15_MIN,
    maxActiveRuns: values.AGENT_MAX_ACTIVE_RUNS,
  };
}

function modelChoice(values: z.infer<typeof AgentSchema>): ModelChoice | null {
  if (values.PI_PROVIDER === 'faux') {
    const script = z.array(ScriptStepSchema).safeParse(parseJson(values.PI_FAUX_SCRIPT ?? '[]'));
    if (!script.success) throw new ConfigError(['PI_FAUX_SCRIPT']);
    return { provider: 'faux', script: script.data };
  }
  if (!values.OPENROUTER_API_KEY) return null;
  return { provider: 'openrouter', modelId: values.PI_MODEL_ID, apiKey: values.OPENROUTER_API_KEY };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function issueKeys(error: z.ZodError): string[] {
  return [...new Set(error.issues.map((issue) => String(issue.path[0] ?? 'env')))];
}
