import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type { AnyObjectSchema, SchemaOutput } from '@modelcontextprotocol/sdk/server/zod-compat.js';
import {
  ErrorCode,
  McpError,
  ToolListChangedNotificationSchema,
  type Notification,
  type Request,
  type Result,
  type Implementation,
} from '@modelcontextprotocol/sdk/types.js';
import { sdkOutputValidator } from './sdk-output-validator.js';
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
