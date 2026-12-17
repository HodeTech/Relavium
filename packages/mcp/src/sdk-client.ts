import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type {
  RequestHandlerExtra,
  RequestOptions,
} from '@modelcontextprotocol/sdk/shared/protocol.js';
import type { AnyObjectSchema, SchemaOutput } from '@modelcontextprotocol/sdk/server/zod-compat.js';
import {
  CallToolResultSchema,
  ErrorCode,
  McpError,
  ToolListChangedNotificationSchema,
  type CallToolRequest,
  type Notification,
  type Request,
  type Result,
  type Implementation,
} from '@modelcontextprotocol/sdk/types.js';
import { sdkOutputValidator, type OutputContracts } from './sdk-output-validator.js';
import type { SdkTransportOwner } from './sdk-work.js';

/** Wrap public SDK handler registration; the SDK still owns parsing and protocol dispatch. */
export class OwnedSdkClient extends Client {
  readonly #owner: SdkTransportOwner;
  #toolListRevision = 0;
  #transportClosed = false;
  toolListInvalidation: (() => void) | undefined;

  constructor(info: Implementation, owner: SdkTransportOwner) {
    super(info, { capabilities: {}, jsonSchemaValidator: sdkOutputValidator });
    this.#owner = owner;
    this.setNotificationHandler(ToolListChangedNotificationSchema, () => this.#invalidateTools());
    this.onclose = () => {
      this.#transportClosed = true;
      if (!this.#owner.retired) this.#invalidateTools();
    };
    // The same SDK MethodNotFound response, through its public fallback handler, gives
    // unsupported requests an observable handler lifetime instead of an unowned callback.
    this.fallbackRequestHandler = (_request, extra) =>
      this.#owner.handleServerRequest(extra.requestId, extra.signal, () =>
        Promise.reject(new McpError(ErrorCode.MethodNotFound, 'Method not found')),
      );
  }

  get toolListRevision(): number {
    return this.#toolListRevision;
  }

  get transportClosed(): boolean {
    return this.#transportClosed;
  }

  // Client.callTool consults only the latest page. Use the same public SDK
  // request and result schema, with the complete walk's task and output checks.
  async callListedTool(
    params: CallToolRequest['params'],
    options: RequestOptions,
    contracts: OutputContracts | undefined,
  ) {
    if (contracts?.requiredTasks.has(params.name))
      throw new McpError(ErrorCode.InvalidRequest, 'This tool requires task-based execution.');
    const result = await this.request(
      { method: 'tools/call', params },
      CallToolResultSchema,
      options,
    );
    const validate = contracts?.validators.get(params.name);
    if (validate === undefined) return result;
    if (result.structuredContent === undefined) {
      if (!result.isError)
        throw new McpError(
          ErrorCode.InvalidRequest,
          'The tool did not return required structured content.',
        );
      return result;
    }
    try {
      if (validate(result.structuredContent).valid) return result;
    } catch {
      // The SDK validator may throw diagnostics containing server data.
    }
    throw new McpError(
      ErrorCode.InvalidParams,
      'Structured content does not match the tool output schema.',
    );
  }

  observeToolCallFailure(error: unknown): void {
    if (error instanceof McpError && error.code === Number(ErrorCode.InvalidParams))
      this.#invalidateTools();
  }

  #invalidateTools(): void {
    this.#toolListRevision += 1;
    this.toolListInvalidation?.();
  }

  override setRequestHandler<T extends AnyObjectSchema>(
    requestSchema: T,
    handler: (
      request: SchemaOutput<T>,
      extra: RequestHandlerExtra<Request, Notification>,
    ) => Result | Promise<Result>,
  ): void {
    // Protocol's constructor registers its own ping handler through this public method.
    // The closure reads #owner only when the handler runs, after construction completes.
    super.setRequestHandler(requestSchema, (request, extra) =>
      this.#owner.handleServerRequest(extra.requestId, extra.signal, () =>
        Promise.resolve(handler(request, extra)),
      ),
    );
  }
}
