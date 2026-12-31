import type OpenAI from 'openai';
import type {
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import { AIRateLimitError, parseAIError } from './errors';
import { logPrompt } from './privacy';
import type { ProviderName } from './providers';

/**
 * A tool the model may call. `parameters` is the JSON Schema the provider sees;
 * `execute` receives the raw parsed arguments and must validate them itself.
 * Whatever it returns is sent back to the model as JSON.
 */
export interface LoopTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(args: unknown): Promise<unknown>;
}

export interface ToolCallRecord {
  name: string;
  args: unknown;
  result: unknown;
  error?: string;
}

export type ToolLoopStopReason = 'done' | 'max_steps' | 'token_budget' | 'deadline';

export interface ToolLoopResult {
  /** The model's last plain-text reply. */
  message: string;
  calls: ToolCallRecord[];
  steps: number;
  tokensUsed: number;
  stopReason: ToolLoopStopReason;
}

export interface RunToolLoopParams {
  client: OpenAI;
  model: string;
  provider?: ProviderName | 'unknown';
  messages: ChatCompletionMessageParam[];
  tools: LoopTool[];
  /** Model round trips allowed before the loop stops. Default 12. */
  maxSteps?: number;
  /** Total tokens (prompt + completion, all steps) allowed per request. Default 60 000. */
  tokenBudget?: number;
  maxTokensPerStep?: number;
  /** Text tool results pass through before they go back to the model (redaction). */
  transformResult?: (json: string) => string;
  /** Raw tool-argument JSON passes through this before parsing (restoring redacted tokens). */
  transformArgs?: (json: string) => string;
  onToolCall?: (record: ToolCallRecord) => void;
  source?: string;
  /**
   * When the run must be over (epoch ms), e.g. before a serverless time limit.
   * No model call starts too close to it; one that runs into it is cut off and
   * the loop returns what it has with stopReason "deadline" (K4).
   */
  deadline?: number;
}

export const DEFAULT_MAX_STEPS = 12;
export const DEFAULT_TOKEN_BUDGET = 60_000;
const MAX_RESULT_CHARS = 6_000;
/** Less time than this left, and no further model call starts. */
export const MIN_STEP_MS = 6_000;
/** The longest wait on a rate limit inside one run. */
const MAX_RATE_LIMIT_WAIT_MS = 30_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs the model with tools until it answers without calling one, or a limit
 * is reached. Tool errors are returned to the model as `{ error }` so it can
 * correct itself; they never abort the loop.
 */
export async function runToolLoop(params: RunToolLoopParams): Promise<ToolLoopResult> {
  const {
    client,
    model,
    provider = 'unknown',
    tools,
    maxSteps = DEFAULT_MAX_STEPS,
    tokenBudget = DEFAULT_TOKEN_BUDGET,
    maxTokensPerStep = 1024,
    transformResult = (s) => s,
    transformArgs = (s) => s,
    onToolCall,
    source = 'toolLoop',
    deadline,
  } = params;
  const timeLeft = () => (deadline === undefined ? Infinity : deadline - Date.now());

  const messages: ChatCompletionMessageParam[] = [...params.messages];
  const byName = new Map(tools.map((t) => [t.name, t]));
  const toolSpecs: ChatCompletionTool[] = tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

  const calls: ToolCallRecord[] = [];
  let tokensUsed = 0;
  let lastText = '';

  for (let step = 1; step <= maxSteps; step++) {
    // On the final allowed step, ask for an answer instead of more tool calls.
    const finalStep = step === maxSteps;
    logPrompt(source, provider, messages);

    if (timeLeft() < MIN_STEP_MS) {
      return { message: lastText, calls, steps: step - 1, tokensUsed, stopReason: 'deadline' };
    }

    let response;
    for (let attempt = 1; ; attempt++) {
      try {
        response = await client.chat.completions.create(
          {
            model,
            messages,
            max_tokens: maxTokensPerStep,
            ...(finalStep ? {} : { tools: toolSpecs, tool_choice: 'auto' as const }),
          },
          // The loop handles waits and the deadline itself, so the SDK does not retry.
          deadline === undefined ? undefined : { timeout: Math.max(1_000, timeLeft() - 1_000), maxRetries: 0 },
        );
        break;
      } catch (err) {
        const parsed = parseAIError(err, provider);
        // A rate limit with a short, known wait that still leaves time for the call: wait once.
        const wait = parsed instanceof AIRateLimitError ? parsed.retryAfterMs : undefined;
        if (attempt === 1 && wait !== undefined && wait <= MAX_RATE_LIMIT_WAIT_MS && timeLeft() - wait >= MIN_STEP_MS) {
          await sleep(wait);
          continue;
        }
        // Cut off by the deadline: return what the run has so far.
        if (deadline !== undefined && timeLeft() <= 1_000 && !(parsed instanceof AIRateLimitError)) {
          return { message: lastText, calls, steps: step, tokensUsed, stopReason: 'deadline' };
        }
        throw parsed;
      }
    }

    tokensUsed += response.usage?.total_tokens ?? 0;
    const choice = response.choices[0]?.message;
    lastText = choice?.content ?? lastText;
    const toolCalls: ChatCompletionMessageToolCall[] = choice?.tool_calls ?? [];

    if (toolCalls.length === 0 || finalStep) {
      return {
        message: lastText,
        calls,
        steps: step,
        tokensUsed,
        stopReason: toolCalls.length === 0 ? 'done' : 'max_steps',
      };
    }

    messages.push({ role: 'assistant', content: choice?.content ?? null, tool_calls: toolCalls });

    for (const call of toolCalls) {
      const record = await executeCall(call, byName, transformArgs);
      calls.push(record);
      onToolCall?.(record);
      const payload = record.error ? { error: record.error } : record.result;
      let json = JSON.stringify(payload ?? null);
      if (json.length > MAX_RESULT_CHARS) json = `${json.slice(0, MAX_RESULT_CHARS)}…(truncated)`;
      messages.push({ role: 'tool', tool_call_id: call.id, content: transformResult(json) });
    }

    if (tokensUsed >= tokenBudget) {
      return { message: lastText, calls, steps: step, tokensUsed, stopReason: 'token_budget' };
    }
  }

  return { message: lastText, calls, steps: maxSteps, tokensUsed, stopReason: 'max_steps' };
}

async function executeCall(
  call: ChatCompletionMessageToolCall,
  byName: Map<string, LoopTool>,
  transformArgs: (json: string) => string,
): Promise<ToolCallRecord> {
  const name = call.function.name;
  const tool = byName.get(name);
  let args: unknown = {};
  try {
    args = call.function.arguments ? JSON.parse(transformArgs(call.function.arguments)) : {};
  } catch {
    return { name, args: call.function.arguments, result: null, error: 'Arguments were not valid JSON.' };
  }
  if (!tool) return { name, args, result: null, error: `Unknown tool: ${name}` };
  try {
    return { name, args, result: await tool.execute(args) };
  } catch (err) {
    return { name, args, result: null, error: err instanceof Error ? err.message : String(err) };
  }
}
