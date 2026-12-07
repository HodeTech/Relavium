import { z } from 'zod';
import type { ContentPart } from '@relavium/shared';
import { UpstreamModelIdSchema } from '@relavium/shared/provider-definition';

import { assertStreamable, assertSupported, mediaSupportReason } from '../capabilities.js';
import { LlmProviderError, makeLlmError } from '../llm-error.js';
import { prepareOwnedRequest } from '../output-cap.js';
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
import { responsesContinuationHandle } from './responses-continuation.js';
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
const MIN_OUTPUT_TOKENS = 16;
const nativeId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/u);
const nativeToolName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/u);
const outputItem = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('message'),
    content: z
      .array(
        z.discriminatedUnion('type', [
          z.object({ type: z.literal('output_text'), text: z.string().max(MAX_STREAM_TEXT) }),
          z.object({ type: z.literal('refusal'), refusal: z.string().max(MAX_STREAM_TEXT) }),
        ]),
      )
      .max(512),
  }),
  z.object({
    type: z.literal('function_call'),
    id: nativeId,
    call_id: nativeId,
    name: nativeToolName,
    arguments: z.string().max(MAX_TOOL_ARGS),
  }),
  z.object({
    type: z.literal('reasoning'),
    id: nativeId,
    summary: z.array(z.object({ text: z.string().max(MAX_FRAME_REASONING_CHARS) })).max(128),
    encrypted_content: z.string().max(MAX_TOOL_ARGS).nullish(),
  }),
]);
const nativeResult = z.object({
  id: nativeId,
  model: z.string().refine((model) => UpstreamModelIdSchema.safeParse(model).success),
  status: z.enum(['completed', 'incomplete', 'failed']),
  output: z.array(outputItem).max(512),
  usage: z.unknown(),
  incomplete_details: z.object({ reason: z.string().max(128) }).nullish(),
});
const streamFrame = z.object({
  type: z.string().min(1).max(96),
  sequence_number: z.number().int().nonnegative(),
  delta: z.string().optional(),
  item_id: nativeId.optional(),
  output_index: z.number().int().min(0).max(511).optional(),
  name: nativeToolName.optional(),
  item: z.unknown(),
  arguments: z.string().max(MAX_TOOL_ARGS).optional(),
  response: z.unknown(),
});
const usageFrame = z.object({ usage: z.unknown() });
const responseIdentity = z.object({ id: nativeId });
const outputKind = z.object({ type: z.string().min(1).max(64) });
const nativeFunction = z.object({
  type: z.literal('function_call'),
  id: nativeId,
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
  #response: string | undefined;

  constructor(provider: ResponsesBinding['id']) {
    this.#provider = provider;
  }

  response(value: unknown): void {
    const identity = responseIdentity.safeParse(value);
    if (!identity.success || (this.#response !== undefined && this.#response !== identity.data.id))
      this.#invalid();
    this.#response = identity.data.id;
  }

  isCurrentResponse(id: string): boolean {
    return this.#response === id;
  }

  item(frame: ResponsesFrame, complete: boolean): void {
    const kind = outputKind.safeParse(frame.item);
    if (!kind.success || frame.output_index === undefined) this.#invalid();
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
    if (result.status !== 'completed') return;
    let count = 0;
    for (const [index, item] of result.output.entries()) {
      if (item.type !== 'function_call') continue;
      count++;
      const current = this.#functions.get(index);
      if (
        current?.itemDone !== true ||
        current.argumentsDone !== item.arguments ||
        !this.#same(current.item, item)
      )
        this.#invalid();
    }
    if (count !== this.#functions.size) this.#invalid();
  }

  #same(left: NativeFunction, right: NativeFunction): boolean {
    return left.id === right.id && left.call_id === right.call_id && left.name === right.name;
  }

  #invalid(): never {
    throw invalid(
      this.#provider,
      'protocol',
      'The provider changed or omitted a Responses event identity.',
    );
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
          if (message.role === 'assistant' && owned !== undefined) input.push(owned);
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
  return input;
}

function requestBody(
  request: LlmRequest,
  binding: ResponsesBinding,
  stream: boolean,
  continuation: (signature: string) => ContinuationItem | undefined,
): { readonly body: object; readonly req: LlmRequest; readonly cap: number } {
  const { request: req, plan } = prepareOwnedRequest(request, binding.id, 'custom');
  const cap = plan.mappedValue ?? binding.outputLimit;
  const compat = binding.profile.compat;
  if (
    req.model !== binding.model ||
    cap === undefined ||
    !Number.isSafeInteger(cap) ||
    cap < MIN_OUTPUT_TOKENS ||
    (binding.outputLimit !== undefined && cap > binding.outputLimit)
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
  assertSupported(binding.id, binding.support, req, { catalogAuthoritative: false });
  const media = mediaSupportReason(binding.support, req);
  if (media !== null)
    throw invalid(
      binding.id,
      'bad_request',
      'The selected Responses profile cannot use that media.',
    );
  if (stream) assertStreamable(binding.id, binding.support);
  const toolChoice = choice(req.toolChoice, binding);
  const tools = req.tools?.map((definition) => {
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
      input: wireInput(req, binding, continuation),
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

function resultFromWire(
  value: unknown,
  req: LlmRequest,
  binding: ResponsesBinding,
  remember: (item: ContinuationItem) => string | undefined,
  statusHint?: 'completed' | 'incomplete' | 'failed',
  correlation?: ResponsesCorrelation,
): LlmResult {
  const checked = nativeResult.safeParse(value);
  if (!checked.success)
    throw invalid(binding.id, 'protocol', 'The provider returned an invalid response.');
  correlation?.terminal(checked.data);
  const {
    output,
    status,
    model,
    incomplete_details: incomplete,
    usage: nativeUsage,
  } = checked.data;
  const usage = responsesUsage(
    nativeUsage,
    status !== 'failed',
    usageApplicability(req, req.reasoningEffort !== undefined),
  );
  if (status === 'failed')
    throw new LlmProviderError({
      ...makeLlmError({
        provider: binding.id,
        kind: 'unknown',
        message: 'The provider could not complete the response.',
      }),
      usage,
    });
  const content: ContentPart[] = [];
  const calls = new Set<string>();
  const itemIds = new Set<string>();
  const toolNames = new Set(req.tools?.map(({ name }) => name));
  let refused = false;
  if (model !== binding.model || (statusHint !== undefined && status !== statusHint))
    throw invalid(binding.id, 'protocol', 'The provider returned an unverified response identity.');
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
        text: item.summary.map(({ text }) => text).join('\n'),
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
    throw invalid(binding.id, 'protocol', 'The provider omitted the requested tool call.');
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

/** A stateless Responses adapter for one reviewed model and destination. */
export function createOpenAiResponsesAdapter(binding: ResponsesBinding): LlmProvider {
  if (binding.profile.protocol !== 'openai-responses')
    throw invalid(binding.id, 'bad_request', 'Select a Responses protocol profile for this route.');
  const continuations = new Map<string, ContinuationItem>();
  const pendingContinuation = (output: ProviderOutputGuard) => {
    const items = new Map<string, ContinuationItem>();
    return {
      remember: (item: ContinuationItem): string | undefined => {
        if (items.size === 32) return undefined;
        output.assertClean(item);
        const handle = responsesContinuationHandle(item);
        if (handle === undefined) return undefined;
        items.set(handle, item);
        return handle;
      },
      publish() {
        for (const [handle, item] of items) {
          continuations.set(handle, item);
          if (continuations.size > 32) {
            const oldest = continuations.keys().next().value;
            if (oldest !== undefined) continuations.delete(oldest);
          }
        }
      },
    };
  };
  const continuation = (signature: string) => continuations.get(signature);
  return trackNativeInvocation(
    {
      id: binding.id,
      customEndpoint: true,
      supports: binding.support,
      ...(binding.contextLimit === undefined
        ? {}
        : {
            contextLimit: (model: string) =>
              model === binding.model ? binding.contextLimit : undefined,
          }),
      async generate(request, _key, options) {
        const { body, req, cap } = requestBody(request, binding, false, continuation);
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
          const pending = pendingContinuation(output);
          const result = resultFromWire(wire, req, binding, pending.remember);
          assertResultClean(result, output);
          if (result.stopReason !== 'content_filter') pending.publish();
          return result;
        } catch (error) {
          throw failedCall(binding.id, error, work, usage);
        } finally {
          work.retire();
        }
      },
      stream(request, _key, invocation) {
        const options = captureInvocationOptions(invocation);
        return retiringStream(async function* (setWork) {
          let work: ProviderInvocationWork | undefined;
          let terminal: LlmResult | undefined;
          let terminalReport: ReturnType<typeof terminalOpenAiUsage>;
          let usage: UsageEvidence | undefined;
          const output = new ProviderOutputGuard(binding.id);
          try {
            const { body, req, cap } = requestBody(request, binding, true, continuation);
            const active = new ProviderInvocationWork(options, req.signal);
            work = active;
            setWork(active);
            const response = await postProfiledRoute(
              binding,
              '/responses',
              body,
              active,
              output,
              options,
            );
            let sequence = -1;
            let textLength = 0;
            const textChunks: string[] = [];
            const correlation = new ResponsesCorrelation(binding.id);
            const pending = pendingContinuation(output);
            for await (const { event, data } of active.ownIterator(
              providerServerEvents(response),
            )) {
              const frame = streamFrame.safeParse(decodeJson(data, binding.id));
              if (terminal !== undefined) {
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
                      const report = terminalOpenAiUsage(candidate, replay.data.usage, 'responses');
                      if (terminalUsageConflicts(terminalReport, report))
                        usage = contradictoryTerminalUsage(terminal.usage);
                    }
                  }
                }
                throw invalid(
                  binding.id,
                  'protocol',
                  'The provider sent an event after completing the response.',
                );
              }
              if (
                !frame.success ||
                (event !== undefined && event !== frame.data.type) ||
                frame.data.sequence_number <= sequence
              )
                throw invalid(
                  binding.id,
                  'protocol',
                  'The provider sent an invalid Responses stream event.',
                );
              const value = frame.data;
              sequence = value.sequence_number;
              if (value.type === 'response.output_text.delta') {
                if (value.delta === undefined)
                  throw invalid(binding.id, 'protocol', 'A text event is missing its delta.');
                textLength += value.delta.length;
                if (textLength > MAX_STREAM_TEXT)
                  throw invalid(binding.id, 'protocol', 'The provider text exceeded its limit.');
                textChunks.push(value.delta);
                const text = output.chunk('text', value.delta);
                if (text !== '') yield { type: 'text_delta', text };
              } else if (
                value.type === 'response.created' ||
                value.type === 'response.in_progress'
              ) {
                correlation.response(value.response);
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
                  terminal = confirmed;
                }
              }
            }
            if (terminal === undefined)
              throw invalid(
                binding.id,
                'unknown',
                'The provider stream ended before the response was confirmed.',
              );
            const text = terminal.content
              .filter((part) => part.type === 'text')
              .map(({ text }) => text)
              .join('');
            assertResultClean(terminal, output);
            if (textChunks.length > 0 && textChunks.join('') !== text)
              throw invalid(
                binding.id,
                'protocol',
                'The provider text disagrees with its completed response.',
              );
            if (textChunks.length === 0 && text.length > 0) yield { type: 'text_delta', text };
            const tail = output.finish('text');
            if (tail !== '') yield { type: 'text_delta', text: tail };
            if (terminal.stopReason !== 'content_filter') pending.publish();
            yield* finalChunks(terminal);
          } catch (error) {
            yield {
              type: 'error',
              error: failedCall(
                binding.id,
                error,
                work,
                usage,
                terminal !== undefined && usage?.kind === 'complete',
              ).llmError,
            };
          } finally {
            work?.retire();
          }
        });
      },
    },
    true,
  );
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
    usageApplicability(request, request.reasoningEffort !== undefined),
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
  yield { type: 'stop', stopReason: result.stopReason, usage: result.usage };
}
