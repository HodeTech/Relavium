type Connection = {
  readonly transport: 'http' | 'sse' | 'websocket';
  readonly local: boolean;
  readonly bearer: boolean;
};

export interface NetworkProfileSet {
  readonly publicWeb?: true;
  readonly authoredHttp?: true;
  readonly pages?: true;
  readonly keyed?: 'interactive' | 'unattended';
  readonly connections?: readonly Connection[];
  readonly guidedSchema?: string;
}

// ADR-0224. Ordinary builds use the same host policy. Actual admissions
// still require the native store, a live interactive turn and eligible recipients.
export const installed: NetworkProfileSet = {
  publicWeb: true,
  authoredHttp: true,
  pages: true,
  keyed: 'unattended',
  // Public Exa tools/list, verified with mcpLiveToolProofs on 2026-12-14.
  guidedSchema: 'ceb2f28db2ced46ace7472a1b3cf2fdb2024fd978578d6e14fe266d3a879ef9f',
  connections: [
    { transport: 'http', local: false, bearer: false },
    { transport: 'sse', local: false, bearer: false },
    { transport: 'http', local: false, bearer: true },
    { transport: 'sse', local: false, bearer: true },
    { transport: 'http', local: true, bearer: false },
    { transport: 'sse', local: true, bearer: false },
    { transport: 'websocket', local: true, bearer: false },
  ],
};
