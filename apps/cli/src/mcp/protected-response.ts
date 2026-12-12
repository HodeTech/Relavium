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

function inspectData(check: McpResponseCredentialCheck, data: string): boolean {
  assertMcpResponseClean(check, data);
  const decoded = parseJson(data);
  if (decoded !== invalidJson) assertMcpResponseClean(check, decoded);
  return decoded !== invalidJson;
}

/** Release checked bytes. SSE is serialized from the same fields the filter inspected. */
export function inspectMcpResponseFrame(
  check: McpResponseCredentialCheck,
  bytes: Uint8Array,
  eventStream: boolean,
  firstFrame: boolean,
  requireJson: boolean,
): Uint8Array {
  // A BOM has meaning only at the start of the response.
  const text = new TextDecoder('utf-8', { ignoreBOM: !firstFrame, fatal: true }).decode(bytes);
  if (!eventStream) {
    if (!inspectData(check, text) && requireJson)
      throw new SafeEgressError('network', 'MCP JSON response could not be checked.');
    return bytes;
  }
  assertMcpResponseClean(check, text);
  const data: string[] = [];
  const fields: string[] = [];
  let event: string | undefined;
  for (const line of text.split(/\r\n|[\r\n]/u)) {
    if (line === '') break;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /u, '');
    if (field === 'data') data.push(value);
    if (field === 'event') event = value;
    // The SDK ignores extension fields. Emitting only the protocol fields
    // also makes every frame independent of decoder chunk boundaries.
    if (field === 'data' || field === 'event' || field === 'id' || field === 'retry')
      fields.push(field + ': ' + value);
  }
  if (data.length > 0) {
    const payload = data.join('\n');
    const checkedJson = inspectData(check, payload);
    if (
      (event === undefined || event === '' || event === 'message') &&
      payload !== '' &&
      !checkedJson
    )
      throw new SafeEgressError('network', 'MCP event data could not be checked.');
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
  fields.push('', '');
  return new TextEncoder().encode(fields.join('\n'));
}
