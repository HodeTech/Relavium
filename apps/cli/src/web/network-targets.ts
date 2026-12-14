type Connection = {
  readonly transport: 'http' | 'sse' | 'websocket';
  readonly local: boolean;
  readonly bearer: boolean;
};

export interface NetworkProfileSet {
  readonly authoredHttp?: true;
  readonly pages?: true;
  readonly keyed?: 'interactive' | 'unattended';
  readonly connections?: readonly Connection[];
  readonly guidedSchema?: string;
}

export interface NetworkTarget {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly profiles: NetworkProfileSet;
}

// ADR-0217. Each entry requires installed-package and native evidence.
// A page or MCP entry includes the unattended trials. A keyed route can
// separately require per-request review on an interactive-only store.
// Do not populate it from a config file, an environment variable or discovery.
export const installed: readonly NetworkTarget[] = [];
