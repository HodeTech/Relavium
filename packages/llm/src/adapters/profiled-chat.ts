import { requestEvidenceFields } from './request-evidence.js';
import { z } from 'zod';
import { RESPONSE_PROTOCOL_NOTICES } from '@relavium/shared';
import type { ContentPart, ReasoningEffort, StopReason } from '@relavium/shared';
import { UpstreamModelIdSchema } from '@relavium/shared/provider-definition';

import { assertStreamable, assertSupported, mediaSupportReason } from '../capabilities.js';
import { LlmProviderError } from '../llm-error.js';
import { prepareOwnedRequest } from '../output-cap.js';
import { toWire } from '../tool-normalizer.js';
import type { LlmProvider, LlmRequest, UsageEvidence } from '../types.js';
import {
  captureInvocationOptions,
  chatReceiptObserver,
  ProviderInvocationWork,
  retiringStream,
  trackNativeInvocation,
} from './invocation-work.js';
import {
  contradictoryTerminalUsage,
  interruptedUsage,
  missingUsage,
  nativeFieldPresent,
  hasChatAudio,
  NativeStreamUsage,
  type UsageApplicability,
  openAiUsage,
  retainUsageObservation,
  terminalOpenAiUsage,
  terminalUsageConflicts,
  usageApplicability,
} from './native-usage.js';
import { noteTitleTransport } from '../title-route.js';
import { mapStopReason, profiledChatMessages } from './openai.js';
import {
  assertReportedUsageLimits,
  assertRetainedUsageLimits,
  decodeRouteJson,
  failedRouteCall,
  postProfiledRoute,
  ProviderOutputGuard,
  routeCallError,
  type ProfiledRouteBinding,
  type ReportedUsageBounds,
} from './profiled-route-call.js';
import { providerServerEvents } from './provider-event-stream.js';
import { assertStrictOpenAiSchema } from './profiled-openai-schema.js';

const MAX_ARG_CHARS = 128 * 1024;
const MAX_TOOLS_PER_TURN = 128;
const MAX_TEXT_CHARS = 4 * 1024 * 1024;
const identifier = z
  .string()
  .min(1)
  .max(256)
  // Opaque correlation token. Never parse the provider's namespace as a tool name.
  .regex(/^[!-~]+$/u);
const toolName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/u);
const finishReason = z.enum(['stop', 'length', 'tool_calls', 'content_filter']);
const deltaCall = z.object({
  // Non-streaming tool calls have no index.
  index: z
    .number()
    .int()
    .min(0)
    .max(MAX_TOOLS_PER_TURN - 1)
    .optional(),
  type: z.literal('function').nullish(),
  id: identifier.nullish(),
  function: z.object({
    name: toolName.nullish(),
    arguments: z.string().max(MAX_ARG_CHARS).nullish(),
  }),
});
const message = z.object({
  // Reject mixed failure or unsupported output before projecting a delta or a JSON reply.
  error: z.null().optional(),
  function_call: z.null().optional(),
  audio: z.null().optional(),
  role: z.literal('assistant').optional(),
  content: z.string().max(MAX_TEXT_CHARS).nullish(),
  refusal: z.string().max(MAX_TEXT_CHARS).nullish(),
  reasoning_content: z.string().max(MAX_TEXT_CHARS).nullish(),
  reasoning: z.string().max(MAX_TEXT_CHARS).nullish(),
  tool_calls: z.array(deltaCall).max(MAX_TOOLS_PER_TURN).nullish(),
});
const responseSchema = z.object({
  error: z.null().optional(),
  id: z.string().min(1).max(256),
  model: z.string().refine((model) => UpstreamModelIdSchema.safeParse(model).success),
  choices: z
    .array(
      z.object({
        index: z.literal(0),
        error: z.null().optional(),
        finish_reason: finishReason.nullish(),
        message: message.optional(),
        delta: message.optional(),
      }),
    )
    .max(1),
  usage: z.unknown().optional(),
});
type Message = z.infer<typeof message>;
type Reply = z.infer<typeof responseSchema>;

function completion(value: unknown, binding: ProfiledRouteBinding): Reply {
  const checked = responseSchema.safeParse(value);
  if (!checked.success || checked.data.model !== binding.model)
    throw routeCallError(binding.id, 'protocol', RESPONSE_PROTOCOL_NOTICES.chatIdentity);
  return checked.data;
}

function reasoningSetting(
  binding: ProfiledRouteBinding,
  effort: ReasoningEffort | undefined,
): object {
  if (effort === undefined) return {};
  const value = binding.effortValues?.[effort];
  if (binding.support.reasoning && value !== undefined) {
    switch (binding.profile.compat.reasoning_control) {
      case 'evren-thinking':
        return value === 'enabled' || value === 'disabled'
          ? { thinking: value === 'enabled' }
          : { reasoning_effort: value };
      case 'openai-effort':
        return binding.nestedReasoningEffort
          ? { reasoning: { effort: value } }
          : { reasoning_effort: value };
      case 'deepseek-thinking':
        if (value === 'disabled') return { thinking: { type: 'disabled' } };
        if (value === 'none' || value === 'low' || value === 'high' || value === 'max')
          return { reasoning_effort: value };
        break;
    }
  }
  throw routeCallError(
    binding.id,
    'bad_request',
    'Choose a reasoning effort supported by this model.',
  );
}

function requestPayload(request: LlmRequest, binding: ProfiledRouteBinding, stream: boolean) {
  const { request: req, plan } = prepareOwnedRequest(request, binding.id, 'custom');
  const compat = binding.profile.compat;
  const requestedCap = plan.mappedValue ?? binding.defaultChatOutput ?? binding.outputLimit;
  if (
    req.model !== binding.model ||
    requestedCap === undefined ||
    !Number.isSafeInteger(requestedCap) ||
    requestedCap < 1 ||
    (binding.outputLimit !== undefined && requestedCap > binding.outputLimit) ||
    Object.keys(req.providerOptions ?? {}).length > 0
  )
    throw routeCallError(
      binding.id,
      'bad_request',
      'Use the bound model and a qualified output limit.',
    );
  const cap = Math.min(requestedCap, binding.accountOutputLimit ?? requestedCap);
  if (cap < 1)
    throw routeCallError(
      binding.id,
      'bad_request',
      'The approved account output limit is below the protocol minimum.',
    );
  assertSupported(binding.id, binding.support, req, { catalogAuthoritative: false });
  if (mediaSupportReason(binding.support, req) !== null)
    throw routeCallError(binding.id, 'bad_request', 'The selected route cannot use this media.');
  if (stream) assertStreamable(binding.id, binding.support);
  for (const { role, content } of req.messages) {
    for (const part of content) {
      if (
        (part.type === 'tool_call' && (role !== 'assistant' || part.providerExecuted === true)) ||
        (part.type === 'tool_result' && (role !== 'tool' || part.providerExecuted === true)) ||
        (role === 'tool' && part.type !== 'tool_result')
      )
        throw routeCallError(
          binding.id,
          'bad_request',
          'The selected route cannot replay the tool exchange.',
        );
    }
  }
  if (
    (req.tools?.length ?? 0) > 0 &&
    (compat.reasoning_control === 'deepseek-thinking' || compat.usage_layout === 'deepseek') &&
    !(
      req.reasoningEffort === 'off' &&
      (binding.effortValues?.off === 'disabled' || binding.effortValues?.off === 'none')
    )
  )
    throw routeCallError(
      binding.id,
      'bad_request',
      'Turn thinking off to use tools on this compatible route.',
    );
  const choice = req.toolChoice;
  if (
    choice !== undefined &&
    (!binding.support.tools || (compat.tool_choice !== 'auto_required_named' && choice !== 'auto'))
  )
    throw routeCallError(
      binding.id,
      'bad_request',
      'The selected route cannot apply this tool choice.',
    );
  const tools = req.tools?.map((definition) => {
    const wire = toWire(definition, 'openai');
    if (!('function' in wire))
      throw routeCallError(
        binding.id,
        'bad_request',
        'A local tool schema could not be normalized.',
      );
    if (compat.tool_strict === true) assertStrictOpenAiSchema(wire.function.parameters, binding.id);
    return {
      ...wire,
      function: {
        ...wire.function,
        ...(typeof compat.tool_strict === 'boolean' ? { strict: compat.tool_strict } : {}),
      },
    };
  });
  const format = req.responseFormat;
  if (
    format?.type === 'json' &&
    (binding.structuredOutput !== true ||
      compat.structured_output === 'omit' ||
      (compat.structured_output === 'json_object' && format.strict === true))
  )
    throw routeCallError(
      binding.id,
      'bad_request',
      'The selected route cannot apply a structured response.',
    );
  if (format?.type === 'json' && format.strict === true)
    assertStrictOpenAiSchema(format.schema, binding.id);
  const responseFormat =
    format?.type !== 'json'
      ? undefined
      : compat.structured_output === 'json_object'
        ? { type: 'json_object' }
        : {
            type: 'json_schema',
            json_schema: {
              name: format.name?.replace(/[^A-Za-z0-9_-]/gu, '_').slice(0, 64) || 'response',
              schema: format.schema,
              ...(format.strict === undefined ? {} : { strict: format.strict }),
            },
          };
  return {
    req,
    cap,
    body: {
      model: binding.model,
      messages: profiledChatMessages(
        req,
        binding.id,
        compat.system_role ?? 'system',
        compat.text_parts === 'parts',
        compat.usage_layout === 'evren' ? { video: binding.support.media.input.video } : undefined,
      ),
      stream,
      [compat.output_field ?? 'max_tokens']: cap,
      ...(req.temperature === undefined ? {} : { temperature: req.temperature }),
      ...(req.stopSequences === undefined ? {} : { stop: req.stopSequences }),
      ...(tools === undefined || tools.length === 0 ? {} : { tools }),
      ...(choice === undefined || compat.tool_choice === 'omit'
        ? {}
        : {
            tool_choice:
              typeof choice === 'string'
                ? choice
                : { type: 'function', function: { name: choice.name } },
          }),
      ...(tools !== undefined && tools.length > 0 && compat.parallel_tools === 'boolean'
        ? { parallel_tool_calls: binding.support.parallelToolCalls }
        : {}),
      ...(responseFormat === undefined ? {} : { response_format: responseFormat }),
      ...(stream && compat.stream_usage === 'include_usage'
        ? { stream_options: { include_usage: true } }
        : {}),
      ...reasoningSetting(binding, req.reasoningEffort),
    },
  };
}

type ToolCall = { readonly id: string; readonly name: string; args: string[]; length: number };

class ChatFold {
  readonly #calls = new Map<number, ToolCall>();
  readonly #ids = new Set<string>();
  readonly #tools: ReadonlySet<string>;
  readonly #binding: ProfiledRouteBinding;
  #refused = false;
  #visible = 0;
  #responseId: string | undefined;
  stop: StopReason | undefined;

  constructor(binding: ProfiledRouteBinding, request: LlmRequest) {
    this.#binding = binding;
    this.#tools = new Set(request.tools?.map(({ name }) => name));
  }

  expectResponse(id: string) {
    if (this.#responseId !== undefined && this.#responseId !== id)
      this.#invalid('The provider changed the response identity.');
    this.#responseId = id;
  }

  acceptMessage(
    value: Message,
    streamed: boolean,
  ): { readonly text?: string; readonly reasoning?: string } {
    if (this.stop !== undefined) this.#invalid('The provider sent content after completion.');
    this.#refused ||= (value.refusal?.length ?? 0) > 0;
    const field = this.#binding.profile.compat.reasoning_field;
    const reasoning =
      field === 'reasoning'
        ? value.reasoning
        : field === 'reasoning_content'
          ? (value.reasoning_content ??
            (this.#binding.profile.compat.usage_layout === 'evren' ? value.reasoning : undefined))
          : undefined;
    const text = value.content;
    this.#visible += (text?.length ?? 0) + (reasoning?.length ?? 0);
    if (this.#visible > MAX_TEXT_CHARS)
      this.#invalid('The provider response exceeded its text limit.');
    for (const [position, call] of (value.tool_calls ?? []).entries()) {
      const index = streamed ? call.index : position;
      if (index === undefined) this.#invalid('The streamed tool call has no index.');
      const current = this.#calls.get(index);
      const id = call.id ?? undefined;
      const name = call.function.name ?? undefined;
      const args = call.function.arguments ?? undefined;
      if (current === undefined) {
        if (id === undefined || name === undefined || !this.#tools.has(name) || this.#ids.has(id))
          this.#invalid(RESPONSE_PROTOCOL_NOTICES.unknownTool);
        this.#ids.add(id);
        this.#calls.set(index, {
          id,
          name,
          args: args === undefined ? [] : [args],
          length: args?.length ?? 0,
        });
      } else {
        if (
          (id !== undefined && id !== current.id) ||
          (name !== undefined && name !== current.name)
        )
          this.#invalid('The provider changed the tool call identity.');
        if (args !== undefined) {
          current.length += args.length;
          if (current.length > MAX_ARG_CHARS)
            this.#invalid('The tool arguments exceeded their limit.');
          current.args.push(args);
        }
      }
    }
    return {
      ...(text == null || text === '' ? {} : { text }),
      ...(reasoning == null || reasoning === '' ? {} : { reasoning }),
    };
  }

  finish(reason: z.infer<typeof finishReason>, request: LlmRequest) {
    if (this.stop !== undefined) this.#invalid('The provider finished the response twice.');
    this.stop = this.#refused ? 'content_filter' : mapStopReason(reason);
    if (
      this.stop === 'tool_use' &&
      (this.#calls.size === 0 ||
        [...this.#calls.keys()].some((index) => index >= this.#calls.size) ||
        // Respect an explicit parallel_tool_calls=false. An omitted control
        // makes no such promise. Each call still goes through the engine.
        (this.#calls.size > 1 &&
          (this.#binding.singleToolCallOnly === true ||
            (this.#binding.profile.compat.parallel_tools === 'boolean' &&
              !this.#binding.support.parallelToolCalls))))
    )
      this.#invalid(RESPONSE_PROTOCOL_NOTICES.toolResult);
    if (this.stop === 'stop' && this.#calls.size !== 0)
      this.#invalid(RESPONSE_PROTOCOL_NOTICES.toolFinish);
    const choice = request.toolChoice;
    if (
      (this.stop === 'tool_use' &&
        (choice === 'none' ||
          (typeof choice === 'object' &&
            [...this.#calls.values()].some(({ name }) => name !== choice.name)))) ||
      (this.stop === 'stop' && (choice === 'required' || typeof choice === 'object'))
    )
      this.#invalid('The provider failed to honor the requested tool choice.');
    if (request.exactOneShot === true && this.stop !== 'stop')
      this.#invalid('The response did not complete the requested text call.');
  }

  *tools(): Iterable<Extract<ContentPart, { type: 'tool_call' }>> {
    if (this.stop !== 'tool_use') return;
    for (const [, call] of [...this.#calls.entries()].sort(([a], [b]) => a - b)) {
      const args = decodeRouteJson(call.args.join(''), this.#binding.id);
      if (typeof args !== 'object' || args === null || Array.isArray(args))
        this.#invalid(RESPONSE_PROTOCOL_NOTICES.toolShape);
      yield { type: 'tool_call', id: call.id, name: call.name, args };
    }
  }

  #invalid(message: string): never {
    throw routeCallError(this.#binding.id, 'protocol', message);
  }
}

const usageFrame = z.object({ usage: z.unknown().optional() });
const rejectedFrame = usageFrame.extend({ choices: z.unknown().optional() });

function chatApplicability(req: LlmRequest): UsageApplicability {
  // Off can have several qualified wire spellings (e.g. no_think).
  return usageApplicability(
    req,
    req.reasoningEffort !== undefined && req.reasoningEffort !== 'off',
  );
}

/** Usage is decoded JSON. Once a native audio axis appears, later cumulative
 * frames must report it too, even on profiles that only accept text. */
function withReportedAudio(applicable: UsageApplicability, raw: unknown): UsageApplicability {
  if (typeof raw !== 'object' || raw === null) return applicable;
  return {
    ...applicable,
    inputAudio:
      applicable.inputAudio ||
      ('prompt_tokens_details' in raw &&
        nativeFieldPresent(raw.prompt_tokens_details, 'audio_tokens')),
    outputAudio:
      applicable.outputAudio ||
      ('completion_tokens_details' in raw &&
        nativeFieldPresent(raw.completion_tokens_details, 'audio_tokens')),
  };
}

function chatUsage(
  raw: unknown,
  binding: ProfiledRouteBinding,
  applicable: UsageApplicability,
  authoritative: boolean,
  guard: ProviderOutputGuard,
  outputLimit: number,
  cumulative?: ReportedUsageBounds,
): UsageEvidence {
  guard.assertClean(raw);
  assertReportedUsageLimits(binding, raw, 'chat', outputLimit, cumulative);
  const usage = openAiUsage(raw, binding.profile.compat.usage_layout === 'deepseek', applicable);
  guard.assertClean(usage);
  return interruptedUsage(usage, authoritative);
}

/** Keep admission and new work on the original cancellation signal. Only
 * a keyless one-shot with headers in hand may finish reading one receipt.
 * The caller's deadline still wins publication and the transport retains
 * its own limits, including any shorter timeout. */
async function keylessCompletion(
  binding: ProfiledRouteBinding,
  work: ProviderInvocationWork,
  post: (route: ProfiledRouteBinding) => Promise<Response>,
): Promise<unknown> {
  const transport = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let expired = false;
  let receiving = false;
  const cancel = () => {
    expired = true;
    transport.abort();
    // Request native cleanup without waiting for a foreign cancel hook.
    // The validated transport retains its own socket and iterator work.
    void reader?.cancel().catch(() => undefined);
  };
  const withdraw = () => {
    // A socket can still be connecting after the dispatch marker.
    if (receiving) timer = setTimeout(cancel, 50);
    else transport.abort();
  };
  const onReceiptHeaders = () => {
    if (receiving) return;
    receiving = true;
    // A transport can acknowledge its original request even after it was
    // cancelled. Bound the read from the first moment a body is available.
    if (work.signal.aborted) withdraw();
  };
  work.signal.addEventListener('abort', withdraw, { once: true });
  try {
    const response = await post({
      ...binding,
      fetch(input, init, scope) {
        const signal = transport.signal;
        return binding.fetch(
          input,
          { ...init, signal },
          scope && { ...scope, signal, onReceiptHeaders },
        );
      },
    });
    onReceiptHeaders();
    reader = response.body?.getReader();
    if (!reader) throw new Error('missing response');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    // The transport owns ordinary response limits. Only reads continuing
    // after withdrawal spend the smaller late-receipt allowance.
    let lateBytes = 0;
    let lateReads = 0;
    while (!expired && lateReads < 256) {
      const chunk = await reader.read();
      if (expired) break;
      if (chunk.done) return JSON.parse(text + decoder.decode());
      const value: unknown = chunk.value;
      if (!(value instanceof Uint8Array)) break;
      if (work.signal.aborted) {
        lateReads++;
        lateBytes += value.byteLength;
        if (lateBytes > 65536) break;
      }
      text += decoder.decode(value, { stream: true });
    }
    throw new Error('incomplete response');
  } finally {
    work.signal.removeEventListener('abort', withdraw);
    clearTimeout(timer);
    cancel();
    reader?.releaseLock();
  }
}

export function createProfiledChatAdapter(source: ProfiledRouteBinding): LlmProvider {
  const binding: ProfiledRouteBinding = Object.freeze({
    ...source,
    profile: { ...source.profile, compat: { ...source.profile.compat } },
  });
  if (binding.profile.protocol !== 'openai-chat')
    throw routeCallError(
      binding.id,
      'bad_request',
      'Select a Chat Completions profile for this route.',
    );
  const adapter = trackNativeInvocation(
    {
      id: binding.id,
      supports: binding.support,
      customEndpoint: true,
      ...(binding.contextLimit === undefined
        ? {}
        : {
            contextLimit: (model: string) =>
              model === binding.model ? binding.contextLimit : undefined,
          }),
      async generate(request, _key, options) {
        const { req, body, cap } = requestPayload(request, binding, false);
        const applicable = chatApplicability(req);
        const work = new ProviderInvocationWork(options, req.signal);
        const output = new ProviderOutputGuard(binding.id);
        let usage: UsageEvidence | undefined;
        try {
          const value: unknown = await work.retainWork(async () => {
            const post = (route: ProfiledRouteBinding) =>
              postProfiledRoute(route, '/chat/completions', body, work, output, options);
            if (req.exactOneShot && binding.credentialMode === 'none')
              return keylessCompletion(binding, work, post);
            const response = await post(binding);
            work.assertActive();
            return response.json();
          });
          const observed = usageFrame.safeParse(value);
          if (observed.success)
            usage = chatUsage(observed.data.usage, binding, applicable, false, output, cap);
          // Keyless one-shot responses have no credential to echo. Reject
          // all output if the transport attached one, preserving usage.
          if (req.exactOneShot && binding.credentialMode === 'none') output.assertKeyless();
          const reply = completion(value, binding);
          const choice = reply.choices[0];
          if (
            choice?.message === undefined ||
            choice.finish_reason == null ||
            choice.delta !== undefined
          )
            throw routeCallError(
              binding.id,
              'protocol',
              'The provider returned an incomplete chat result.',
            );
          const fold = new ChatFold(binding, req);
          const content: ContentPart[] = [];
          const part = fold.acceptMessage(choice.message, false);
          fold.finish(choice.finish_reason, req);
          if (part.reasoning !== undefined)
            content.push({ type: 'reasoning', text: part.reasoning });
          if (part.text !== undefined) content.push({ type: 'text', text: part.text });
          content.push(...fold.tools());
          output.assertClean(content);
          usage = chatUsage(reply.usage, binding, applicable, true, output, cap);
          work.finishSuccess(binding.id, usage);
          return {
            content,
            stopReason: fold.stop ?? 'error',
            ...requestEvidenceFields(req, cap),
            usage,
            raw: undefined,
          };
        } catch (error) {
          throw failedRouteCall(binding.id, error, work, usage);
        } finally {
          work.retireAfterOutcome();
        }
      },
      stream(request, _key, invocation) {
        const options = captureInvocationOptions(invocation);
        const observeReceipt = chatReceiptObserver(options);
        return retiringStream(async function* (setWork) {
          let work: ProviderInvocationWork | undefined;
          let usage = missingUsage();
          const observations = new NativeStreamUsage(binding.id);
          // At most the finish frame and one footer. Invalid tails can
          // contradict either receipt but can never establish a new one.
          const reports: ReturnType<typeof terminalOpenAiUsage>[] = [];
          const output = new ProviderOutputGuard(binding.id);
          try {
            const { req, body, cap } = requestPayload(request, binding, true);
            const active = new ProviderInvocationWork(options, req.signal);
            work = active;
            setWork(active);
            const fold = new ChatFold(binding, req);
            const cumulative =
              binding.sharedContextLimit === undefined ? undefined : { input: 0, output: 0 };
            let applicable = chatApplicability(req);
            const readUsage = (raw: unknown, authoritative: boolean) => {
              try {
                applicable = withReportedAudio(applicable, raw);
                const candidate = chatUsage(
                  raw,
                  binding,
                  applicable,
                  authoritative,
                  output,
                  cap,
                  cumulative,
                );
                if (cumulative)
                  assertRetainedUsageLimits(
                    binding,
                    cumulative,
                    retainUsageObservation(usage, candidate),
                  );
                return candidate;
              } catch (error) {
                // A conflicting footer can arrive in the same read as a valid
                // receipt. Withdraw its authority before exposing queued text.
                if (
                  cumulative &&
                  error instanceof LlmProviderError &&
                  error.llmError.code === 'route_usage_limit'
                ) {
                  usage = contradictoryTerminalUsage(usage);
                  observeReceipt?.(usage);
                  throw new LlmProviderError({ ...error.llmError, usage });
                }
                throw error;
              }
            };
            const recordTerminalUsage = (raw: unknown, mayConfirm = true) => {
              const candidate = readUsage(raw, true);
              const report = terminalOpenAiUsage(candidate, raw, 'chat');
              if (!mayConfirm) {
                if (!reports.some((previous) => terminalUsageConflicts(previous, report))) return;
                usage = contradictoryTerminalUsage(usage);
                observeReceipt?.(usage);
                throw routeCallError(
                  binding.id,
                  'protocol',
                  'The provider changed final token usage.',
                );
              }
              reports.push(report);
              const previous = observations.evidence;
              observations.requireMedia(applicable);
              try {
                // A malformed footer cannot replace verified counters, but
                // it can reveal a previously unreported media axis.
                if (
                  previous.kind === 'complete' &&
                  candidate.kind !== 'complete' &&
                  (candidate.reason === 'invalid_fields' ||
                    candidate.reason === 'contradictory_fields')
                )
                  return;
                observations.observe({ evidence: candidate, report: report ?? {} }, true);
              } finally {
                // Publish a contradiction before any queued text can reach the consumer.
                usage = observations.evidence;
                if (previous !== usage) observeReceipt?.(usage);
              }
            };
            // Rejected frames cannot authorize a receipt. They can still
            // disclose a missing media axis, including on a malformed choice.
            const checkRejectedMedia = (wire: unknown) => {
              if (usage.kind !== 'complete') return;
              const frame = rejectedFrame.safeParse(wire);
              if (!frame.success) return;
              applicable = withReportedAudio(applicable, frame.data.usage);
              if (hasChatAudio(frame.data.choices))
                applicable = { ...applicable, outputAudio: true };
              observations.requireMedia(applicable);
              if (usage !== observations.evidence) {
                usage = observations.evidence;
                observeReceipt?.(usage);
              }
            };
            const readFrame = (wire: unknown) => {
              const observed = usageFrame.safeParse(wire);
              if (reports.length === 0 && observed.success && observed.data.usage != null) {
                const evidence = readUsage(observed.data.usage, false);
                observations.observe({ evidence, report: undefined }, false);
                usage = observations.evidence;
              }
              try {
                const reply = completion(wire, binding);
                fold.expectResponse(reply.id);
                return reply;
              } catch (error) {
                checkRejectedMedia(wire);
                throw error;
              }
            };
            let sawDone = false;
            let sawUsageFooter = false;
            let reasoningOpen = false;
            let textStarted = false;
            yield* providerServerEvents(
              () => postProfiledRoute(binding, '/chat/completions', body, active, output, options),
              () => sawDone,
              active,
              ({ data, event }, emit, checkTailOnly) => {
                if (event === 'error')
                  throw routeCallError(
                    binding.id,
                    'protocol',
                    RESPONSE_PROTOCOL_NOTICES.streamEvent,
                  );
                if (checkTailOnly && (reports.length === 0 || data === '[DONE]')) return;
                if (data === '[DONE]') {
                  if (sawDone || fold.stop === undefined)
                    throw routeCallError(
                      binding.id,
                      'protocol',
                      sawDone
                        ? 'The provider repeated the end of the stream.'
                        : RESPONSE_PROTOCOL_NOTICES.missingFinish,
                    );
                  sawDone = true;
                  return;
                }
                const wire = decodeRouteJson(data, binding.id);
                const reply = readFrame(wire);
                const choice = reply.choices[0];
                if (
                  checkTailOnly ||
                  sawDone ||
                  sawUsageFooter ||
                  (fold.stop !== undefined && choice !== undefined)
                ) {
                  if (
                    reports.length !== 0 &&
                    reply.usage != null &&
                    (choice === undefined ||
                      (choice.finish_reason != null &&
                        choice.delta !== undefined &&
                        choice.message === undefined))
                  )
                    recordTerminalUsage(reply.usage, false);
                  checkRejectedMedia(wire);
                  if (checkTailOnly) return;
                  throw routeCallError(
                    binding.id,
                    'protocol',
                    'The provider sent an event after completion.',
                  );
                }
                if (choice === undefined) {
                  if (reply.usage == null)
                    throw routeCallError(
                      binding.id,
                      'protocol',
                      'The provider sent an empty chat stream event.',
                    );
                  if (fold.stop !== undefined) {
                    recordTerminalUsage(reply.usage);
                    sawUsageFooter = true;
                  }
                  return;
                }
                if (choice.delta === undefined || choice.message !== undefined)
                  throw routeCallError(
                    binding.id,
                    'protocol',
                    'The provider sent an invalid chat stream event.',
                  );
                const part = fold.acceptMessage(choice.delta, true);
                if (!active.signal.aborted && part.reasoning !== undefined) {
                  if (textStarted)
                    throw routeCallError(
                      binding.id,
                      'protocol',
                      'The provider sent reasoning after response text.',
                    );
                  const text = output.chunk('reasoning', part.reasoning);
                  if (text !== '' && !reasoningOpen) {
                    reasoningOpen = true;
                    emit({ type: 'reasoning_start', id: 'reasoning' });
                  }
                  if (text !== '') emit({ type: 'reasoning_delta', id: 'reasoning', text });
                }
                if (!active.signal.aborted && part.text !== undefined) {
                  textStarted = true;
                  const tail = output.finish('reasoning');
                  if (tail !== '') {
                    if (!reasoningOpen) {
                      reasoningOpen = true;
                      emit({ type: 'reasoning_start', id: 'reasoning' });
                    }
                    emit({ type: 'reasoning_delta', id: 'reasoning', text: tail });
                  }
                  if (reasoningOpen) {
                    emit({ type: 'reasoning_end', id: 'reasoning' });
                    reasoningOpen = false;
                  }
                  const text = output.chunk('text', part.text);
                  if (text !== '') emit({ type: 'text_delta', text });
                }
                if (choice.finish_reason != null) {
                  fold.finish(choice.finish_reason, req);
                  if (reply.usage != null) recordTerminalUsage(reply.usage);
                  else if (usage.kind === 'partial') observeReceipt?.(usage);
                }
              },
            );
            active.assertActive();
            if (fold.stop === undefined)
              throw routeCallError(
                binding.id,
                'protocol',
                'The provider stream ended without a finish reason.',
              );
            const tools = [...fold.tools()];
            output.assertClean(tools);
            const reasoningTail = output.finish('reasoning');
            if (reasoningTail !== '') {
              if (!reasoningOpen) yield { type: 'reasoning_start', id: 'reasoning' };
              reasoningOpen = true;
              yield { type: 'reasoning_delta', id: 'reasoning', text: reasoningTail };
            }
            if (reasoningOpen) yield { type: 'reasoning_end', id: 'reasoning' };
            const textTail = output.finish('text');
            if (textTail !== '') yield { type: 'text_delta', text: textTail };
            active.finishSuccess(binding.id, usage);
            for (const tool of tools) {
              yield { type: 'tool_call_start', id: tool.id, name: tool.name };
              yield {
                type: 'tool_call_delta',
                id: tool.id,
                argsJsonDelta: JSON.stringify(tool.args),
              };
              yield { type: 'tool_call_end', id: tool.id };
            }
            yield {
              type: 'stop',
              stopReason: fold.stop,
              ...requestEvidenceFields(req, cap),
              usage,
            };
          } catch (error) {
            yield {
              type: 'error',
              error: failedRouteCall(binding.id, error, work, usage, usage.kind === 'complete')
                .llmError,
            };
          } finally {
            work?.retireAfterOutcome();
          }
        });
      },
    },
    true,
  );
  noteTitleTransport(adapter, binding);
  return adapter;
}
