import type { NetworkTarget } from './network-targets.js';

// Only the private macOS qualification bundle imports this module. The
// installed CLI keeps its own empty table. These entries grant no consent.
export const installed: readonly NetworkTarget[] = [
  {
    platform: 'darwin',
    arch: 'arm64',
    profiles: {
      authoredHttp: true,
      pages: true,
      keyed: 'interactive',
      // Public Exa tools/list on 2026-12-14, checked with mcpLiveToolProofs.
      guidedSchema: 'ceb2f28db2ced46ace7472a1b3cf2fdb2024fd978578d6e14fe266d3a879ef9f',
      connections: [
        { transport: 'http', local: false, bearer: false },
        { transport: 'sse', local: false, bearer: false },
        { transport: 'http', local: true, bearer: false },
        { transport: 'sse', local: true, bearer: false },
        { transport: 'websocket', local: true, bearer: false },
      ],
    },
  },
];
