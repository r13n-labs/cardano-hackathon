import type { StreamFn } from '@earendil-works/pi-agent-core';
import {
  type Api,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type Model,
} from '@earendil-works/pi-ai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** One scripted model reply for tests: plain text, or a single tool call. */
export type ScriptStep = { text: string } | { toolCall: { name: string; args: { [key: string]: JsonValue } } };

export type ModelChoice =
  | { provider: 'openrouter'; modelId: string; apiKey: string }
  | { provider: 'faux'; script: readonly ScriptStep[] };

export interface ModelSource {
  model: Model<Api>;
  streamFn: StreamFn;
  getApiKey?: (provider: string) => string | undefined;
}

/** The configured model is unknown or not free. There is never a fallback to another model. */
export class ModelChoiceError extends Error {
  override name = 'ModelChoiceError';
}

// OpenRouter's free variants end in ":free", and "openrouter/free" routes among them. Its other routers list a
// zero price in the catalog but can pick paid models, so a zero price alone is not enough.
const FREE_MODEL_ID = /(:free$)|(^openrouter\/free$)/;

export function createModelSource(choice: ModelChoice): ModelSource {
  const models = createModels();
  if (choice.provider === 'faux') {
    const faux = fauxProvider({ tokensPerSecond: 1_000_000 });
    models.setProvider(faux.provider);
    faux.setResponses(choice.script.map(toFauxMessage));
    return { model: faux.getModel(), streamFn: models.streamSimple.bind(models) };
  }
  models.setProvider(openrouterProvider());
  const model = models.getModel('openrouter', choice.modelId);
  if (!model) throw new ModelChoiceError(`Unknown model ${choice.modelId}.`);
  if (!isFreeModel(model)) throw new ModelChoiceError(`Model ${choice.modelId} is not free.`);
  const apiKey = choice.apiKey;
  return {
    model,
    streamFn: models.streamSimple.bind(models),
    getApiKey: (provider) => (provider === 'openrouter' ? apiKey : undefined),
  };
}

export function isFreeModel(model: Model<Api>): boolean {
  const { input, output, cacheRead, cacheWrite } = model.cost;
  return FREE_MODEL_ID.test(model.id) && input === 0 && output === 0 && cacheRead === 0 && cacheWrite === 0;
}

function toFauxMessage(step: ScriptStep) {
  return 'text' in step
    ? fauxAssistantMessage([fauxText(step.text)])
    : fauxAssistantMessage([fauxToolCall(step.toolCall.name, step.toolCall.args)], { stopReason: 'toolUse' });
}
