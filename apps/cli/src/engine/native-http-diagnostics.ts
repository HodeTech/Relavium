import { debuglog } from 'node:util';

const httpDiagnostics = debuglog('http');
const streamDiagnostics = debuglog('stream');

/** Node can log native response bytes before the egress protection sees them. */
export function nativeHttpDiagnosticsEnabled(): boolean {
  return httpDiagnostics.enabled || streamDiagnostics.enabled;
}
