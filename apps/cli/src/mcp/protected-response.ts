import { SafeEgressError } from '@relavium/db';

/** A request-local exact-value check owned by native credential custody. */
export type McpResponseCredentialCheck = (value: unknown) => boolean;

export class McpProtectedResponseError extends SafeEgressError {
  constructor() {
    super('network', 'MCP response contained protected data.');
  }
}

export function assertMcpResponseClean(check: McpResponseCredentialCheck, value: unknown): void {
  if (check(value)) throw new McpProtectedResponseError();
}

const invalidJson = Symbol('invalid MCP JSON');

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return invalidJson;
  }
}

function inspectData(check: McpResponseCredentialCheck, data: string): void {
  assertMcpResponseClean(check, data);
  const decoded = parseJson(data);
  if (decoded !== invalidJson) assertMcpResponseClean(check, decoded);
}

/** Inspect raw wire text and decoded JSON values and keys before exposing a frame to the SDK. */
export function inspectMcpResponseFrame(
  check: McpResponseCredentialCheck,
  bytes: Uint8Array,
  eventStream: boolean,
): void {
  const text = new TextDecoder().decode(bytes);
  if (!eventStream) {
    inspectData(check, text);
    return;
  }
  assertMcpResponseClean(check, text);
  const data: string[] = [];
  let event: string | undefined;
  for (const line of text.split(/\r\n|[\r\n]/u)) {
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /u, '');
    if (field === 'data') data.push(value);
    if (field === 'event') event = value;
  }
  if (data.length === 0) return;
  const payload = data.join('\n');
  inspectData(check, payload);
  if (event === 'endpoint') {
    // Legacy SSE hands the data field to the SDK as an endpoint URL.
    let decoded: string;
    try {
      decoded = decodeURIComponent(payload);
    } catch {
      throw new SafeEgressError('network', 'MCP endpoint response could not be checked.');
    }
    assertMcpResponseClean(check, decoded);
  }
}
