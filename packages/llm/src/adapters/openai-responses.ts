import { waitForDispatch } from '../dispatch-hold.js';
import { requestEvidenceFields } from './request-evidence.js';
import { z } from 'zod';
import { RESPONSE_PROTOCOL_NOTICES } from '@relavium/shared';
import type { ContentPart, ReasoningEffort } from '@relavium/shared';
import { UpstreamModelIdSchema } from '@relavium/shared/provider-definition';

import { acceptedTiers, bindReviewedEfforts, openAiWireValue } from '../reasoning-wire.js';
import { requestInteraction, type InteractionEpoch } from '../interaction.js';
import { assertStreamable, assertSupported, mediaSupportReason } from '../capabilities.js';
import { LlmProviderError, makeLlmError } from '../llm-error.js';
import { ownedRequestOriginalSignal, prepareOwnedRequest } from '../output-cap.js';
import { toWire } from '../tool-normalizer.js';
import type {
  LlmProvider,
  LlmRequest,
  LlmResult,
  StreamChunk,
  ToolChoice,
  UsageEvidence,
} from '../types.js';
import {
  captureInvocationOptions,
  chatReceiptObserver,
  ProviderInvocationWork,
  retiringStream,
  trackNativeInvocation,
} from './invocation-work.js';
import {
  contradictoryTerminalUsage,
  responsesUsage,
  terminalOpenAiUsage,
  terminalUsageConflicts,
  usageApplicability,
} from './native-usage.js';
import { providerServerEvents } from './provider-event-stream.js';
import { assertStrictOpenAiSchema } from './profiled-openai-schema.js';
import {
  responsesContinuationBytes,
  responsesContinuationHandle,
} from './responses-continuation.js';
import {
  assertReportedUsageLimits,
  decodeRouteJson as decodeJson,
  failedRouteCall as failedCall,
  postProfiledRoute,
  ProviderOutputGuard,
  routeCallError as invalid,
  type ProfiledRouteBinding as ResponsesBinding,
} from './profiled-route-call.js';

const MAX_TOOL_ARGS = 128 * 1024;
const MAX_FRAME_REASONING_CHARS = 256 * 1024;
const MAX_STREAM_TEXT = 4 * 1024 * 1024;
// A terminal event repeats the text, possibly JSON-escaped, with envelope and metadata.
const MAX_RESPONSES_FRAME = 6 * MAX_STREAM_TEXT + 256 * 1024;
const MIN_OUTPUT_TOKENS = 16;
const nativeId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/u);
// Meta uses colon-delimited item identifiers such as msg_abc123:456.
// Compare the complete value verbatim, including its suffix, across events.
const itemId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/u);
const nativeToolName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/u);
const nativeMessage = z.object({
  type: z.literal('message'),
  id: itemId.nullish(),
  role: z.string().optional(),
  status: z.string().optional(),
  content: z
    .array(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('output_text'), text: z.string().max(MAX_STREAM_TEXT) }),
        z.object({ type: z.literal('refusal'), refusal: z.string().max(MAX_STREAM_TEXT) }),
      ]),
    )
    .max(512),
});
const streamedMessage = nativeMessage.partial({ content: true });
const outputItem = z.discriminatedUnion('type', [
  nativeMessage,
  z.object({
    type: z.literal('function_call'),
    status: z.string().nullish(),
    id: itemId,
    call_id: nativeId,
    name: nativeToolName,
    arguments: z.string().max(MAX_TOOL_ARGS),
  }),
  z.object({
    type: z.literal('reasoning'),
    id: itemId,
    status: z.string().nullish(),
    summary: z
      .array(z.object({ text: z.string().max(MAX_FRAME_REASONING_CHARS) }))
      .max(128)
      .nullish(),
    encrypted_content: z.string().max(MAX_TOOL_ARGS).nullish(),
  }),
]);
const nativeResult = z
  .object({
    id: nativeId,
    model: z.string().refine((model) => UpstreamModelIdSchema.safeParse(model).success),
    status: z.enum(['completed', 'incomplete', 'failed']),
    output: z.array(outputItem).max(512),
    usage: z.unknown().optional(),
    incomplete_details: z.object({ reason: z.string().max(128) }).nullish(),
    error: z.unknown().optional(),
  })
  .refine(
    (result) =>
      result.status !== 'completed' ||
      (result.error == null &&
        result.incomplete_details == null &&
        result.output.every(
          (item) =>
            (item.status == null || item.status === 'completed') &&
            (item.type !== 'message' || item.role === undefined || item.role === 'assistant'),
        )),
    { path: ['status'] },
  );
const streamFrame = z.object({
  type: z.string().min(1).max(96),
  sequence_number: z.number().int().nonnegative(),
  delta: z.string().optional(),
  text: z.string().max(MAX_STREAM_TEXT).optional(),
  content_index: z.number().int().min(0).max(511).optional(),
  item_id: itemId.optional(),
  output_index: z.number().int().min(0).max(511).optional(),
  name: nativeToolName.optional(),
  item: z.unknown().optional(),
  part: z.unknown().optional(),
  arguments: z.string().max(MAX_TOOL_ARGS).optional(),
  response: z.unknown().optional(),
});
const usageFrame = z.object({ usage: z.unknown().optional() });
const responseIdentity = z.object({ id: nativeId, model: z.string().optional() });
const outputKind = z.object({
  type: z.string().min(1).max(64),
  id: itemId.nullish(),
  status: z.string().nullish(),
});
const nativeFunction = z.object({
  type: z.literal('function_call'),
  status: z.string().nullish(),
  id: itemId,
  call_id: nativeId,
  name: nativeToolName,
  arguments: z.string().max(MAX_TOOL_ARGS),
});
type NativeFunction = z.infer<typeof nativeFunction>;
type ResponsesFrame = z.infer<typeof streamFrame>;

type StreamedFunction = {
  readonly item: NativeFunction;
  readonly fragments: string[];
  length: number;
  argumentsDone?: string;
  itemDone?: true;
};

class ResponsesCorrelation {
  readonly #provider: ResponsesBinding['id'];
  readonly #functions = new Map<number, StreamedFunction>();
  readonly #itemIds = new Set<string>();
  readonly #calls = new Set<string>();
  readonly #messages = new Map<number, string>();
  readonly #unindexed = new Set<string>();
  readonly #doneMessages = new Map<number, z.infer<typeof streamedMessage>>();
  readonly #finalText = new Map<number | string | undefined, Map<number, string>>();
  #unfinished = false;
  #refused = false;
  #response: string | undefined;

  constructor(provider: ResponsesBinding['id']) {
    this.#provider = provider;
  }

  response(value: unknown, model?: string): void {
    const identity = responseIdentity.safeParse(value);
    if (
      !identity.success ||
      (model !== undefined && identity.data.model !== undefined && identity.data.model !== model) ||
      (this.#response !== undefined && this.#response !== identity.data.id)
    )
      this.#invalid();
    this.#response = identity.data.id;
  }

  isCurrentResponse(id: string): boolean {
    return this.#response === id;
  }

  message(index: number | undefined, id: string | null | undefined): void {
    if (id == null) return;
    if (index === undefined) {
      this.#unindexed.add(id);
      if (this.#unindexed.size > 512) this.#invalid();
      return;
    }
    const seen = this.#messages.get(index);
    if (seen !== undefined && seen !== id) this.#invalid();
    this.#messages.set(index, id);
  }

  messagePart(frame: ResponsesFrame): void {
    this.message(frame.output_index, frame.item_id);
    const part =
      typeof frame.part === 'object' && frame.part !== null && 'type' in frame.part
        ? frame.part
        : undefined;
    if (frame.type.startsWith('response.refusal.') || part?.type === 'refusal')
      this.#refused = true;
    if (frame.type === 'response.output_text.done' && frame.text !== undefined)
      this.#recordText(frame, frame.text);
    if (frame.type === 'response.content_part.done' && part?.type === 'output_text') {
      if (!('text' in part) || typeof part.text !== 'string' || part.text.length > MAX_STREAM_TEXT)
        this.#invalid();
      this.#recordText(frame, part.text);
    }
  }

  #recordText(frame: ResponsesFrame, text: string): void {
    const key = frame.output_index ?? frame.item_id;
    const parts = this.#finalText.get(key) ?? new Map<number, string>();
    const index = frame.content_index ?? 0;
    if (parts.has(index) && parts.get(index) !== text) this.#invalid();
    parts.set(index, text);
    this.#finalText.set(key, parts);
  }

  item(frame: ResponsesFrame, complete: boolean): void {
    const kind = outputKind.safeParse(frame.item);
    if (!kind.success || frame.output_index === undefined) this.#invalid();
    const status = kind.data.status;
    if (status != null && status !== 'completed' && (complete || status !== 'in_progress'))
      this.#unfinished = true;
    if (kind.data.type === 'message') {
      const parsed = streamedMessage.safeParse(frame.item);
      if (!parsed.success || this.#doneMessages.has(frame.output_index)) this.#invalid();
      const message = parsed.data;
      this.message(frame.output_index, message.id);
      if (message.role !== undefined && message.role !== 'assistant') this.#invalid();
      if (message.content?.some((part) => part.type === 'refusal')) this.#refused = true;
      if (complete) this.#doneMessages.set(frame.output_index, message);
    }
    const previous = this.#functions.get(frame.output_index);
    if (kind.data.type !== 'function_call') {
      if (previous !== undefined) this.#invalid();
      return;
    }
    const checked = nativeFunction.safeParse(frame.item);
    if (!checked.success) this.#invalid();
    const item = checked.data;
    if (complete) {
      if (
        (item.status != null && item.status !== 'completed') ||
        previous === undefined ||
        previous.itemDone === true ||
        previous.argumentsDone !== item.arguments ||
        !this.#same(previous.item, item)
      )
        this.#invalid();
      previous.itemDone = true;
    } else {
      if (previous !== undefined || this.#itemIds.has(item.id) || this.#calls.has(item.call_id))
        this.#invalid();
      this.#itemIds.add(item.id);
      this.#calls.add(item.call_id);
      this.#functions.set(frame.output_index, {
        item,
        fragments: item.arguments === '' ? [] : [item.arguments],
        length: item.arguments.length,
      });
    }
  }

  arguments(frame: ResponsesFrame, complete: boolean): void {
    const current =
      frame.output_index === undefined ? undefined : this.#functions.get(frame.output_index);
    if (
      current === undefined ||
      current.item.id !== frame.item_id ||
      (frame.name !== undefined && frame.name !== current.item.name) ||
      current.argumentsDone !== undefined
    )
      this.#invalid();
    if (complete) {
      if (
        frame.arguments === undefined ||
        (current.fragments.length !== 0 && current.fragments.join('') !== frame.arguments)
      )
        this.#invalid();
      current.argumentsDone = frame.arguments;
    } else {
      if (frame.delta === undefined) this.#invalid();
      current.length += frame.delta.length;
      if (current.length > MAX_TOOL_ARGS) this.#invalid();
      if (frame.delta !== '') current.fragments.push(frame.delta);
    }
  }

  terminal(result: z.infer<typeof nativeResult>): void {
    this.response(result);
    if (result.status === 'failed') return;
    if (result.status === 'completed' && this.#unfinished) this.#invalid();
    if (this.#finalText.size > 0) this.#checkFinalText(result.output);
    let count = 0;
    let unnamed = 0;
    this.#checkMessages(result);
    for (const [index, id] of this.#messages) {
      const item = result.output[index];
      if (item?.type !== 'message' || (item.id != null && item.id !== id)) this.#invalid();
    }
    for (const [index, item] of result.output.entries()) {
      if (item.type === 'message') {
        const id = item.id ?? this.#messages.get(index);
        if (id === undefined) unnamed++;
        else this.#unindexed.delete(id);
      }
      if (item.type !== 'function_call') continue;
      const current = this.#functions.get(index);
      // An incomplete response can stop mid-call. Compare the identities already
      // supplied without requiring finished arguments or authorizing execution.
      if (current === undefined && result.status === 'incomplete') continue;
      count++;
      if (
        current === undefined ||
        !this.#same(current.item, item) ||
        (result.status === 'completed' &&
          (current.itemDone !== true || current.argumentsDone !== item.arguments))
      )
        this.#invalid();
    }
    if (count !== this.#functions.size || this.#unindexed.size > unnamed) this.#invalid();
  }

  #checkFinalText(output: z.infer<typeof nativeResult>['output']): void {
    const byId = new Map<string, number>();
    const positions: number[] = [];
    for (const [index, item] of output.entries()) {
      if (item.type !== 'message') continue;
      positions.push(index);
      const id = item.id ?? this.#messages.get(index);
      if (id !== undefined) byId.set(id, index);
    }
    for (const [key, parts] of this.#finalText) {
      const index =
        typeof key === 'number'
          ? key
          : ((key === undefined ? undefined : byId.get(key)) ??
            (positions.length === 1 ? positions[0] : undefined));
      const item = index === undefined ? undefined : output[index];
      if (item?.type !== 'message') this.#invalid();
      for (const [position, text] of parts) {
        const part = item.content[position];
        if (part?.type !== 'output_text' || part.text !== text) this.#invalid();
      }
    }
  }

  #checkMessages(result: z.infer<typeof nativeResult>): void {
    if (
      this.#refused &&
      result.status === 'completed' &&
      !result.output.some(
        (item) => item.type === 'message' && item.content.some((part) => part.type === 'refusal'),
      )
    )
      this.#invalid();
    for (const [index, done] of this.#doneMessages) {
      const item = result.output[index];
      if (
        item?.type !== 'message' ||
        (done.content !== undefined &&
          (done.content.length !== item.content.length ||
            done.content.some((part, i) => {
              const terminal = item.content[i];
              return part.type === 'output_text'
                ? terminal?.type !== part.type || terminal.text !== part.text
                : terminal?.type !== part.type || terminal.refusal !== part.refusal;
            })))
      )
        this.#invalid();
    }
  }

  #same(left: NativeFunction, right: NativeFunction): boolean {
    return left.id === right.id && left.call_id === right.call_id && left.name === right.name;
  }

  #invalid(): never {
    throw invalid(this.#provider, 'protocol', RESPONSE_PROTOCOL_NOTICES.eventIdentity);
  }
}

const terminalStatus = {
  'response.completed': 'completed',
  'response.incomplete': 'incomplete',
  'response.failed': 'failed',
} as const;

function expectedStatus(type: string): 'completed' | 'incomplete' | 'failed' | undefined {
  if (type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed')
    return terminalStatus[type];
  return undefined;
}

type ContinuationItem = {
  readonly type: 'reasoning';
  readonly id: string;
  readonly encrypted_content: string;
  readonly summary: [];
};

function choice(
  input: ToolChoice | undefined,
  binding: ResponsesBinding,
): Exclude<ToolChoice, object> | { readonly type: 'function'; readonly name: string } | undefined {
  if (input === undefined) return undefined;
  const mode = binding.profile.compat.tool_choice;
  if (mode === 'omit' && input === 'auto' && binding.support.tools) return undefined;
  if (!binding.support.tools || mode === 'omit' || (mode === 'auto_only' && input !== 'auto'))
    throw invalid(
      binding.id,
      'bad_request',
      'The selected route does not support this tool choice.',
    );
  return typeof input === 'string' ? input : { type: 'function', name: input.name };
}

function wireInput(
  req: LlmRequest,
  binding: ResponsesBinding,
  continuation: (signature: string) => ContinuationItem | undefined,
): object[] {
  const input: object[] = [];
  const knownCalls = new Set<string>();
  const pendingCalls = new Set<string>();
  for (const message of req.messages) {
    for (const part of message.content) {
      switch (part.type) {
        case 'text':
          if (message.role === 'tool')
            throw invalid(
              binding.id,
              'bad_request',
              'A tool message needs a correlated tool result.',
            );
          input.push({ role: message.role, content: part.text });
          break;
        case 'tool_call':
          if (
            message.role !== 'assistant' ||
            part.providerExecuted === true ||
            !binding.support.tools ||
            !nativeId.safeParse(part.id).success ||
            !nativeToolName.safeParse(part.name).success ||
            knownCalls.has(part.id)
          )
            throw invalid(
              binding.id,
              'bad_request',
              'The selected route cannot replay this tool call.',
            );
          knownCalls.add(part.id);
          pendingCalls.add(part.id);
          input.push({
            type: 'function_call',
            call_id: part.id,
            name: part.name,
            arguments: JSON.stringify(part.args) ?? '{}',
          });
          break;
        case 'tool_result':
          if (
            message.role !== 'tool' ||
            part.providerExecuted === true ||
            !binding.support.tools ||
            (part.media?.length ?? 0) > 0 ||
            !pendingCalls.delete(part.toolCallId)
          )
            throw invalid(
              binding.id,
              'bad_request',
              'The selected route cannot replay this tool result.',
            );
          input.push({
            type: 'function_call_output',
            call_id: part.toolCallId,
            output:
              typeof part.result === 'string' ? part.result : (JSON.stringify(part.result) ?? ''),
          });
          break;
        case 'reasoning': {
          const owned = part.signature === undefined ? undefined : continuation(part.signature);
          if (message.role === 'assistant') {
            if (owned !== undefined) input.push(owned);
          }
          break;
        }
        case 'media':
          throw invalid(
            binding.id,
            'bad_request',
            'The selected Responses profile requires text input.',
          );
      }
    }
  }
  if (pendingCalls.size !== 0)
    throw invalid(binding.id, 'bad_request', 'A tool call is missing its result.');
  return input;
}

function interactionOwner(original: LlmRequest, prepared: LlmRequest) {
  return requestInteraction(original) === undefined ? prepared : original;
}

function requestBody(
  request: LlmRequest,
  binding: ResponsesBinding,
  stream: boolean,
  continuation: (
    request: LlmRequest,
    prepared: LlmRequest,
  ) => (signature: string) => ContinuationItem | undefined,
  official: boolean,
): { readonly body: object; readonly req: LlmRequest; readonly cap: number } {
  const { request: req, plan } = prepareOwnedRequest(
    request,
    binding.id,
    official ? 'official' : 'custom',
  );
  if (
    official &&
    (req.maxTokens === undefined ||
      req.temperature !== undefined ||
      req.cache?.enabled === true ||
      req.responseFormat?.type === 'json')
  )
    throw invalid(
      binding.id,
      'bad_request',
      'Use an explicit output limit and the qualified Responses controls.',
    );
  const requestedCap = plan.mappedValue ?? binding.outputLimit ?? binding.defaultChatOutput;
  const compat = binding.profile.compat;
  if (
    req.model !== binding.model ||
    requestedCap === undefined ||
    !Number.isSafeInteger(requestedCap) ||
    requestedCap < MIN_OUTPUT_TOKENS ||
    (binding.outputLimit !== undefined && requestedCap > binding.outputLimit)
  )
    throw invalid(
      binding.id,
      'bad_request',
      'Use the bound model and a qualified Responses output limit.',
    );
  if ((req.stopSequences?.length ?? 0) !== 0 || Object.keys(req.providerOptions ?? {}).length > 0)
    throw invalid(
      binding.id,
      'bad_request',
      'The selected Responses profile cannot apply these request options.',
    );
  const cap = Math.min(requestedCap, binding.accountOutputLimit ?? requestedCap);
  if (cap < MIN_OUTPUT_TOKENS)
    throw invalid(
      binding.id,
      'bad_request',
      'The approved account output limit is below the protocol minimum.',
    );
  assertSupported(
    binding.id,
    binding.support,
    req,
    official
      ? { provider: binding.id, officialProtocol: 'openai-responses' }
      : { catalogAuthoritative: false },
  );
  const media = mediaSupportReason(binding.support, req);
  if (media !== null)
    throw invalid(
      binding.id,
      'bad_request',
      'The selected Responses profile cannot use that media.',
    );
  if (stream) assertStreamable(binding.id, binding.support);
  const requested = choice(req.toolChoice, binding);
  // Meta accepts only automatic selection. Limit the tools offered to the requested
  // set and keep the original requirement for validating the terminal response.
  const automaticOnly = /^https:\/\/api\.meta\.ai(?::443)?\/v1\/?$/u.test(binding.baseUrl);
  const toolChoice = automaticOnly ? undefined : requested;
  const offered = !automaticOnly
    ? req.tools
    : requested === 'none'
      ? undefined
      : typeof requested === 'object'
        ? req.tools?.filter((tool) => tool.name === requested.name)
        : req.tools;
  if (
    automaticOnly &&
    (requested === 'required' || typeof requested === 'object') &&
    !offered?.length
  )
    throw invalid(binding.id, 'bad_request', 'The selected route needs a declared tool.');
  const tools = offered?.map((definition) => {
    const normalized = toWire(definition, 'openai');
    if (!('function' in normalized))
      throw invalid(binding.id, 'bad_request', 'A local tool schema could not be normalized.');
    if (compat.tool_strict === true)
      assertStrictOpenAiSchema(normalized.function.parameters, binding.id);
    return {
      ...normalized.function,
      type: 'function',
      ...(typeof compat.tool_strict === 'boolean' ? { strict: compat.tool_strict } : {}),
    };
  });
  const format = req.responseFormat;
  if (
    format?.type === 'json' &&
    (compat.structured_output !== 'json_schema' || binding.structuredOutput !== true)
  )
    throw invalid(
      binding.id,
      'bad_request',
      'The selected route does not support a JSON schema response.',
    );
  if (format?.type === 'json' && format.strict === true)
    assertStrictOpenAiSchema(format.schema, binding.id);
  const effort =
    req.reasoningEffort === undefined ? undefined : binding.effortValues?.[req.reasoningEffort];
  if (
    req.reasoningEffort !== undefined &&
    (compat.reasoning_control !== 'openai-effort' || effort === undefined)
  )
    throw invalid(
      binding.id,
      'bad_request',
      'Choose a reasoning effort supported by the selected model.',
    );
  return {
    req,
    cap,
    body: {
      model: binding.model,
      store: false,
      stream,
      input: wireInput(req, binding, continuation(interactionOwner(request, req), req)),
      max_output_tokens: cap,
      ...(req.system === undefined ? {} : { instructions: req.system }),
      ...(req.temperature === undefined ? {} : { temperature: req.temperature }),
      ...(tools === undefined || tools.length === 0 ? {} : { tools }),
      ...(toolChoice === undefined ? {} : { tool_choice: toolChoice }),
      ...(tools !== undefined && tools.length > 0 && compat.parallel_tools === 'boolean'
        ? { parallel_tool_calls: binding.support.parallelToolCalls }
        : {}),
      ...(format?.type !== 'json'
        ? {}
        : {
            text: {
              format: {
                type: 'json_schema',
                name: format.name?.replace(/[^A-Za-z0-9_-]/gu, '_').slice(0, 64) || 'response',
                schema: format.schema,
                ...(format.strict === undefined ? {} : { strict: format.strict }),
              },
            },
          }),
      ...(effort === undefined ? {} : { reasoning: { effort } }),
      ...(compat.reasoning_continuation === 'responses-encrypted'
        ? { include: ['reasoning.encrypted_content'] }
        : {}),
    },
  };
}

// Use only field categories owned by this schema. Zod issue text, input and
// paths can contain provider-controlled data and must not enter the transcript.
function invalidResponseNotice(path: readonly PropertyKey[]): string {
  switch (path[0]) {
    case 'id':
      return RESPONSE_PROTOCOL_NOTICES.invalidId;
    case 'model':
      return RESPONSE_PROTOCOL_NOTICES.invalidModel;
    case 'status':
    case 'incomplete_details':
      return RESPONSE_PROTOCOL_NOTICES.invalidStatus;
    case 'output':
      switch (path[2]) {
        case 'content':
          return RESPONSE_PROTOCOL_NOTICES.invalidContent;
        case 'summary':
        case 'encrypted_content':
          return RESPONSE_PROTOCOL_NOTICES.invalidReasoning;
        case 'call_id':
        case 'name':
        case 'arguments':
          return RESPONSE_PROTOCOL_NOTICES.invalidFunction;
        case 'id':
          return RESPONSE_PROTOCOL_NOTICES.invalidId;
        default:
          return RESPONSE_PROTOCOL_NOTICES.invalidOutput;
      }
    default:
      return RESPONSE_PROTOCOL_NOTICES.invalidResponse;
  }
}

function resultFromWire(
  value: unknown,
  req: LlmRequest,
  binding: ResponsesBinding,
  remember: (item: ContinuationItem) => string | undefined,
  statusHint?: 'completed' | 'incomplete' | 'failed',
  correlation?: ResponsesCorrelation,
): LlmResult | { readonly failure: LlmProviderError; readonly usage: UsageEvidence } {
  const checked = nativeResult.safeParse(value);
  if (!checked.success)
    throw invalid(
      binding.id,
      'protocol',
      invalidResponseNotice(checked.error.issues[0]?.path ?? []),
    );
  correlation?.terminal(checked.data);
  const {
    output,
    status,
    model,
    incomplete_details: incomplete,
    usage: nativeUsage,
  } = checked.data;
  if (model !== binding.model || (statusHint !== undefined && status !== statusHint))
    throw invalid(binding.id, 'protocol', RESPONSE_PROTOCOL_NOTICES.responseIdentity);
  const usage = responsesUsage(
    nativeUsage,
    true,
    usageApplicability(req, responsesThinking(req, binding)),
  );
  if (status === 'failed') {
    // Delay a verified failure until the reader has checked co-delivered
    // receipts for the same response, just as for a completed response.
    const failure = new LlmProviderError({
      ...makeLlmError({
        provider: binding.id,
        kind: 'unknown',
        message: 'The provider could not complete the response.',
      }),
      usage,
    });
    return { failure, usage };
  }
  const content: ContentPart[] = [];
  const calls = new Set<string>();
  const itemIds = new Set<string>();
  const toolNames = new Set(req.tools?.map(({ name }) => name));
  let refused = false;
  for (const item of output) {
    if (item.type === 'message') {
      for (const part of item.content) {
        if (part.type === 'refusal') refused = true;
        else content.push({ type: 'text', text: part.text });
      }
    } else if (item.type === 'function_call') {
      if (status !== 'completed') continue;
      if (
        calls.has(item.call_id) ||
        itemIds.has(item.id) ||
        !toolNames.has(item.name) ||
        req.toolChoice === 'none' ||
        (typeof req.toolChoice === 'object' && req.toolChoice.name !== item.name) ||
        (calls.size > 0 && !binding.support.parallelToolCalls)
      )
        throw invalid(
          binding.id,
          'protocol',
          'The provider returned an unknown or duplicate tool call.',
        );
      calls.add(item.call_id);
      itemIds.add(item.id);
      const args = decodeJson(item.arguments, binding.id);
      if (typeof args !== 'object' || args === null || Array.isArray(args))
        throw invalid(binding.id, 'protocol', 'Tool arguments must be an object.');
      content.push({
        type: 'tool_call',
        id: item.call_id,
        name: item.name,
        args,
      });
    } else {
      const signature =
        status !== 'completed' ||
        item.encrypted_content == null ||
        binding.profile.compat.reasoning_continuation !== 'responses-encrypted'
          ? undefined
          : remember({
              type: 'reasoning',
              id: item.id,
              encrypted_content: item.encrypted_content,
              summary: [],
            });
      content.push({
        type: 'reasoning',
        text: (item.summary ?? []).map(({ text }) => text).join('\n'),
        ...(signature === undefined ? {} : { signature }),
      });
    }
  }
  if (
    !refused &&
    status === 'completed' &&
    calls.size === 0 &&
    (req.toolChoice === 'required' || typeof req.toolChoice === 'object')
  )
    throw invalid(binding.id, 'protocol', RESPONSE_PROTOCOL_NOTICES.missingTool);
  if (req.exactOneShot === true && (status !== 'completed' || calls.size > 0 || refused))
    throw invalid(binding.id, 'protocol', 'The response did not complete the requested text call.');
  return {
    content: refused ? content.filter(({ type }) => type !== 'tool_call') : content,
    stopReason:
      refused || incomplete?.reason === 'content_filter'
        ? 'content_filter'
        : status === 'incomplete'
          ? incomplete?.reason === 'max_output_tokens'
            ? 'length'
            : 'error'
          : calls.size > 0
            ? 'tool_use'
            : 'stop',
    usage,
    raw: undefined,
  };
}

function pilotBounds(context: number, effortValues: readonly string[]) {
  const controls = { effortValues };
  const efforts: Partial<Record<ReasoningEffort, string>> = {};
  for (const tier of acceptedTiers('openai', controls)) {
    efforts[tier] = openAiWireValue(tier, controls);
  }
  return { context, output: 128_000, efforts };
}

/** Independent offline wire fixtures. A new catalog ID cannot opt itself in. */
export function responsesPilotBounds(model: string) {
  switch (model) {
    case 'gpt-5.4-mini':
    case 'gpt-5.5':
      return pilotBounds(model === 'gpt-5.4-mini' ? 400_000 : 1_050_000, [
        'none',
        'low',
        'medium',
        'high',
        'xhigh',
      ]);
    case 'gpt-5.6-luna':
    case 'gpt-5.6-sol':
    case 'gpt-5.6-terra':
    case 'gpt-6-luna':
    case 'gpt-6-sol':
    case 'gpt-6.1-terra':
      return pilotBounds(1_050_000, ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
    case 'gpt-6-astra':
    case 'gpt-6.1-sol':
    case 'gpt-6.2-astra':
    case 'gpt-6.2-sol':
      return pilotBounds(1_050_000, ['low', 'medium', 'high', 'xhigh', 'max']);
    default:
      return undefined;
  }
}

/** Pilot port has no ambient transport, key, endpoint or provider override. */
export interface ResponsesPilot {
  readonly model: string;
  readonly routeKey: string;
  readonly bindingRevision: string;
  readonly toolAccess: 'authored' | 'text-only';
  readonly current: () => boolean;
  readonly exchange: (url: string, body: string, signal: AbortSignal) => Promise<Response>;
}

export const RESPONSES_PILOT_URL = 'https://api.openai.com/v1';

export function createResponsesPilot(input: ResponsesPilot): LlmProvider | undefined {
  const { model, routeKey, bindingRevision, current, exchange } = input;
  const bounds = responsesPilotBounds(model);
  if (
    bounds === undefined ||
    !/^[0-9a-f]{64}$/u.test(routeKey) ||
    !/^[0-9a-f]{64}$/u.test(bindingRevision)
  )
    return undefined;
  const binding: ResponsesBinding = {
    id: 'openai',
    model,
    baseUrl: RESPONSES_PILOT_URL,
    contextLimit: bounds.context,
    outputLimit: bounds.output,
    reportedInputLimit: bounds.context,
    profile: {
      route: 'responses',
      protocol: 'openai-responses',
      preset: 'openai-responses-stateless-v1',
      compat: {
        usage_layout: 'responses',
        tool_choice: 'auto_required_named',
        parallel_tools: 'boolean',
        reasoning_control: 'openai-effort',
        reasoning_continuation: 'responses-encrypted',
        prompt_cache: 'omit',
      },
    },
    support: {
      tools: input.toolAccess === 'authored',
      streaming: true,
      parallelToolCalls: false,
      vision: false,
      promptCache: false,
      reasoning: true,
      media: {
        input: { image: false, audio: false, video: false, document: false },
        outputCombinations: [],
      },
    },
    effortValues: bounds.efforts,
    fetchChecksBeforeDispatch: true,
    credentialMode: 'none',
    async fetch(url, init, work) {
      // A pause may arrive after credential resolution. Leave the one-use
      // approval intact until the hold lifts and recheck it at handoff.
      if (work) {
        for (let hold = work.dispatchHold?.(); hold; hold = work.dispatchHold?.()) {
          await waitForDispatch(hold, work.signal, () =>
            invalid('openai', 'cancelled', 'The request was stopped.'),
          );
          if (work.signal.aborted) break;
        }
        if (work.signal.aborted) throw invalid('openai', 'cancelled', 'The request was stopped.');
      }
      if (
        url !== RESPONSES_PILOT_URL + '/responses' ||
        init?.method !== 'POST' ||
        typeof init.body !== 'string' ||
        work === undefined ||
        current() !== true
      )
        throw invalid(
          'openai',
          'bad_request',
          'Review the current Responses destination before retrying.',
        );
      work.assertChatDispatch?.();
      work.markChatDispatched?.();
      return exchange(url, init.body, work.signal);
    },
  };
  return bindReviewedEfforts(
    responsesAdapter(binding, JSON.stringify([routeKey, bindingRevision])),
    model,
    bounds.efforts,
  );
}

/** A stateless Responses adapter for one reviewed model and destination. */
export function createOpenAiResponsesAdapter(binding: ResponsesBinding): LlmProvider {
  return responsesAdapter(binding);
}

function responsesAdapter(binding: ResponsesBinding, officialBinding?: string): LlmProvider {
  const official = officialBinding !== undefined;
  if (binding.profile.protocol !== 'openai-responses')
    throw invalid(binding.id, 'bad_request', 'Select a Responses protocol profile for this route.');
  const issuer = globalThis.crypto.randomUUID();
  const maxContinuationBytes = 64 * 1024 * 1024;
  const newStore = () => ({
    items: new Map<string, ContinuationItem>(),
    bytes: 0,
    replay: new Array<string>(),
  });
  const identity = (part: ContentPart) =>
    part.type === 'tool_call'
      ? JSON.stringify([part.id, part.name])
      : part.type === 'reasoning'
        ? part.signature
        : undefined;
  const unscoped = newStore();
  const scopes = new WeakMap<NonNullable<LlmRequest['signal']>, ReturnType<typeof newStore>>();
  const interactions = new WeakMap<InteractionEpoch, ReturnType<typeof newStore>>();
  const storeFor = (request: LlmRequest) => {
    const epoch = requestInteraction(request);
    if (epoch !== undefined) {
      if (!epoch.active) throw invalid(binding.id, 'bad_request', 'This interaction has ended.');
      const retained = interactions.get(epoch);
      if (retained !== undefined) return retained;
      const owned = newStore();
      interactions.set(epoch, owned);
      epoch.retain(() => {
        owned.items.clear();
        owned.replay.length = 0;
        owned.bytes = 0;
        interactions.delete(epoch);
      });
      return owned;
    }
    const signal = ownedRequestOriginalSignal(request);
    if (signal === undefined) return unscoped;
    const current = scopes.get(signal);
    if (current !== undefined) return current;
    const store = newStore();
    scopes.set(signal, store);
    return store;
  };
  const pendingContinuation = (output: ProviderOutputGuard, request: LlmRequest) => {
    const pending = newStore();
    return {
      remember: (item: ContinuationItem): string => {
        output.assertClean(item);
        const handle = responsesContinuationHandle(issuer, item);
        if (handle === undefined)
          throw invalid(
            binding.id,
            'protocol',
            'The Responses reasoning continuation is too large.',
          );
        pending.items.set(handle, item);
        pending.bytes += responsesContinuationBytes(handle);
        return handle;
      },
      publish(result: LlmResult) {
        const epoch = requestInteraction(request);
        if (result.stopReason === 'tool_use' && (official || pending.items.size > 0)) {
          if (
            official &&
            (epoch === undefined ||
              !epoch.active ||
              result.content.some(
                (part) => part.type === 'reasoning' && part.signature === undefined,
              ))
          )
            throw invalid(
              binding.id,
              'protocol',
              'The tool interaction lacks its required continuation.',
            );
          epoch?.pin();
          if (official) {
            const store = storeFor(request);
            for (const part of result.content) {
              const token = identity(part);
              if (token !== undefined) store.replay.push(token);
            }
          }
        }
        if (pending.items.size === 0) return;
        const store = storeFor(request);
        if (store === unscoped) {
          // Direct calls without a caller lifetime use a bounded cache.
          for (const handle of store.items.keys()) {
            if (store.bytes + pending.bytes <= maxContinuationBytes) break;
            store.items.delete(handle);
            store.bytes -= responsesContinuationBytes(handle);
          }
        }
        if (store.bytes + pending.bytes > maxContinuationBytes)
          throw invalid(
            binding.id,
            'protocol',
            'The Responses reasoning continuation exceeded its limit.',
          );
        for (const [handle, item] of pending.items) store.items.set(handle, item);
        store.bytes += pending.bytes;
      },
    };
  };
  function continuation(request: LlmRequest, prepared: LlmRequest) {
    if (official) {
      const epoch = requestInteraction(request);
      const expected = epoch === undefined ? [] : storeFor(request).replay;
      let index = 0;
      for (const message of prepared.messages) {
        for (const part of message.content) {
          const token = identity(part);
          if (token !== undefined && token !== expected[index++])
            throw invalid(
              binding.id,
              'bad_request',
              'The response does not belong to this interaction.',
            );
        }
      }
      if (index !== expected.length)
        throw invalid(binding.id, 'bad_request', 'A required response item is missing.');
    }
    return (signature: string) => {
      const item = storeFor(request).items.get(signature);
      if (item === undefined && (official || signature.startsWith(`responses-v2:${issuer}:`)))
        throw invalid(
          binding.id,
          'bad_request',
          'The Responses reasoning continuation is unavailable.',
        );
      return item;
    };
  }
  return trackNativeInvocation(
    {
      id: binding.id,
      ...(officialBinding === undefined
        ? { customEndpoint: true }
        : {
            customEndpoint: false,
            officialProtocol: 'openai-responses' as const,
            attemptBinding: officialBinding,
          }),
      supports: binding.support,
      ...(binding.contextLimit === undefined
        ? {}
        : {
            contextLimit: (model: string) =>
              model === binding.model ? binding.contextLimit : undefined,
          }),
      async generate(request, _key, options) {
        const { body, req, cap } = requestBody(request, binding, false, continuation, official);
        const work = new ProviderInvocationWork(options, req.signal);
        const output = new ProviderOutputGuard(binding.id);
        let usage: UsageEvidence | undefined;
        try {
          const response = await postProfiledRoute(
            binding,
            '/responses',
            body,
            work,
            output,
            options,
          );
          const wire: unknown = await work.retainWork(() => response.json());
          const frame = usageFrame.safeParse(wire);
          if (frame.success) usage = screenedUsage(frame.data.usage, req, output, binding, cap);
          const pending = pendingContinuation(output, interactionOwner(request, req));
          const result = resultFromWire(wire, req, binding, pending.remember);
          if ('failure' in result) throw result.failure;
          assertResultClean(result, output);
          work.finishSuccess(binding.id, result.usage);
          if (result.stopReason !== 'content_filter') pending.publish(result);
          return { ...result, ...requestEvidenceFields(req, cap) };
        } catch (error) {
          throw failedCall(binding.id, error, work, usage);
        } finally {
          work.retireAfterOutcome();
        }
      },
      stream(request, _key, invocation) {
        const options = captureInvocationOptions(invocation);
        const observeReceipt = chatReceiptObserver(options);
        return retiringStream(async function* (setWork) {
          let work: ProviderInvocationWork | undefined;
          const result: { terminal?: ReturnType<typeof resultFromWire> } = {};
          let terminalReport: ReturnType<typeof terminalOpenAiUsage>;
          let usage: UsageEvidence | undefined;
          const output = new ProviderOutputGuard(binding.id);
          try {
            const { body, req, cap } = requestBody(request, binding, true, continuation, official);
            const active = new ProviderInvocationWork(options, req.signal);
            work = active;
            setWork(active);
            let sequence = -1;
            let sawDone = false;
            let textLength = 0;
            const textChunks: string[] = [];
            const correlation = new ResponsesCorrelation(binding.id);
            const pending = pendingContinuation(output, interactionOwner(request, req));
            yield* providerServerEvents(
              () => postProfiledRoute(binding, '/responses', body, active, output, options),
              () => result.terminal !== undefined,
              active,
              ({ event, data }, emit, checkTailOnly) => {
                if (checkTailOnly && result.terminal === undefined) return;
                // A Responses completion owns the result. Some servers also send
                // a bare SSE marker. Keep inspecting queued frames for conflicts.
                if (data === '[DONE]') {
                  if (result.terminal === undefined || sawDone || event !== undefined)
                    throw invalid(binding.id, 'protocol', RESPONSE_PROTOCOL_NOTICES.unexpectedEnd);
                  sawDone = true;
                  return;
                }
                const frame = streamFrame.safeParse(decodeJson(data, binding.id));
                if (result.terminal !== undefined) {
                  if (frame.success && (event === undefined || event === frame.data.type)) {
                    const status = expectedStatus(frame.data.type);
                    if (status !== undefined) {
                      const replay = nativeResult.safeParse(frame.data.response);
                      if (
                        replay.success &&
                        replay.data.status === status &&
                        replay.data.model === binding.model &&
                        correlation.isCurrentResponse(replay.data.id)
                      ) {
                        const candidate = screenedUsage(
                          replay.data.usage,
                          req,
                          output,
                          binding,
                          cap,
                          status !== 'failed',
                        );
                        const report = terminalOpenAiUsage(
                          candidate,
                          replay.data.usage,
                          'responses',
                        );
                        if (terminalUsageConflicts(terminalReport, report)) {
                          usage = contradictoryTerminalUsage(result.terminal.usage);
                          observeReceipt?.(usage);
                        }
                      }
                    }
                  }
                  if (checkTailOnly) return;
                  throw invalid(binding.id, 'protocol', RESPONSE_PROTOCOL_NOTICES.afterCompletion);
                }
                if (
                  !frame.success ||
                  (event !== undefined && event !== frame.data.type) ||
                  frame.data.sequence_number <= sequence
                )
                  throw invalid(binding.id, 'protocol', RESPONSE_PROTOCOL_NOTICES.streamEvent);
                const value = frame.data;
                sequence = value.sequence_number;
                if (value.type === 'response.output_text.delta') {
                  if (active.signal.aborted) return;
                  if (value.delta === undefined)
                    throw invalid(binding.id, 'protocol', 'A text event is missing its delta.');
                  correlation.message(value.output_index, value.item_id);
                  textLength += value.delta.length;
                  if (textLength > MAX_STREAM_TEXT)
                    throw invalid(binding.id, 'protocol', 'The provider text exceeded its limit.');
                  textChunks.push(value.delta);
                  const text = output.chunk('text', value.delta);
                  if (text !== '') emit({ type: 'text_delta', text });
                } else if (
                  value.type === 'response.output_text.done' ||
                  value.type === 'response.content_part.added' ||
                  value.type === 'response.content_part.done' ||
                  value.type === 'response.refusal.delta' ||
                  value.type === 'response.refusal.done' ||
                  value.type === 'response.output_text.annotation.added'
                ) {
                  correlation.messagePart(value);
                } else if (
                  value.type === 'response.created' ||
                  value.type === 'response.in_progress'
                ) {
                  correlation.response(value.response, binding.model);
                } else if (
                  value.type === 'response.output_item.added' ||
                  value.type === 'response.output_item.done'
                ) {
                  correlation.item(value, value.type === 'response.output_item.done');
                } else if (
                  value.type === 'response.function_call_arguments.delta' ||
                  value.type === 'response.function_call_arguments.done'
                ) {
                  correlation.arguments(
                    value,
                    value.type === 'response.function_call_arguments.done',
                  );
                } else if (value.type === 'error') {
                  throw invalid(
                    binding.id,
                    'unknown',
                    'The provider reported a Responses stream failure.',
                  );
                } else {
                  const outcome = expectedStatus(value.type);
                  if (outcome !== undefined) {
                    const frame = usageFrame.safeParse(value.response);
                    if (frame.success)
                      usage = screenedUsage(frame.data.usage, req, output, binding, cap);
                    const confirmed = resultFromWire(
                      value.response,
                      req,
                      binding,
                      pending.remember,
                      outcome,
                      correlation,
                    );
                    output.assertClean(confirmed.usage);
                    usage = confirmed.usage;
                    terminalReport = terminalOpenAiUsage(
                      confirmed.usage,
                      frame.success ? frame.data.usage : undefined,
                      'responses',
                    );
                    result.terminal = confirmed;
                    observeReceipt?.(usage);
                  }
                }
              },
              MAX_RESPONSES_FRAME,
              () => !sawDone,
            );
            active.assertActive();
            const { terminal } = result;
            if (terminal === undefined)
              throw invalid(binding.id, 'protocol', RESPONSE_PROTOCOL_NOTICES.missingTerminal);
            if ('failure' in terminal) throw terminal.failure;
            const text = terminal.content
              .filter((part) => part.type === 'text')
              .map(({ text }) => text)
              .join('');
            assertResultClean(terminal, output);
            if (textChunks.length > 0 && textChunks.join('') !== text)
              throw invalid(binding.id, 'protocol', RESPONSE_PROTOCOL_NOTICES.textMismatch);
            if (textChunks.length === 0 && text.length > 0) yield { type: 'text_delta', text };
            const tail = output.finish('text');
            if (tail !== '') yield { type: 'text_delta', text: tail };
            active.finishSuccess(binding.id, terminal.usage);
            if (terminal.stopReason !== 'content_filter') pending.publish(terminal);
            if (terminal.stopReason === 'tool_use')
              requestInteraction(request)?.recordLayout(terminal.content);
            yield* finalChunks({ ...terminal, ...requestEvidenceFields(req, cap) });
          } catch (error) {
            yield {
              type: 'error',
              error: failedCall(
                binding.id,
                error,
                work,
                usage,
                result.terminal !== undefined && usage?.kind === 'complete',
              ).llmError,
            };
          } finally {
            work?.retireAfterOutcome();
          }
        });
      },
    },
    true,
  );
}

function responsesThinking(request: LlmRequest, binding: ResponsesBinding): boolean {
  const effort =
    request.reasoningEffort === undefined
      ? undefined
      : binding.effortValues?.[request.reasoningEffort];
  return effort !== undefined && effort !== 'none' && effort !== 'disabled';
}

function screenedUsage(
  raw: unknown,
  request: LlmRequest,
  guard: ProviderOutputGuard,
  binding: ResponsesBinding,
  outputLimit: number,
  authoritative = false,
): UsageEvidence {
  guard.assertClean(raw);
  assertReportedUsageLimits(binding, raw, 'responses', outputLimit);
  const usage = responsesUsage(
    raw,
    authoritative,
    usageApplicability(request, responsesThinking(request, binding)),
  );
  guard.assertClean(usage);
  return usage;
}

function assertResultClean(result: LlmResult, output: ProviderOutputGuard): void {
  output.assertClean(result.usage);
  output.assertClean(result.content);
  for (const channel of ['text', 'reasoning'] as const) {
    output.assertClean(
      result.content.flatMap((part) => (part.type === channel ? [part.text] : [])).join(''),
    );
  }
}

function* finalChunks(result: LlmResult): Iterable<StreamChunk> {
  let index = 0;
  for (const part of result.content) {
    if (part.type === 'tool_call' && result.stopReason === 'tool_use') {
      yield { type: 'tool_call_start', id: part.id, name: part.name };
      yield { type: 'tool_call_delta', id: part.id, argsJsonDelta: JSON.stringify(part.args) };
      yield { type: 'tool_call_end', id: part.id };
    }
    if (part.type === 'reasoning') {
      const id = `reasoning-${++index}`;
      yield { type: 'reasoning_start', id };
      if (part.text.length > 0) yield { type: 'reasoning_delta', id, text: part.text };
      yield {
        type: 'reasoning_end',
        id,
        ...(part.signature === undefined ? {} : { signature: part.signature }),
      };
    }
  }
  yield {
    type: 'stop',
    stopReason: result.stopReason,
    requestEvidence: result.requestEvidence,
    usage: result.usage,
  };
}
