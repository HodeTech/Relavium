import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { prepareMcpRegistration } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { McpBearerEndpointError } from './endpoint.js';
import { prepareMcpRegistrationReview } from './registration-review.js';

async function withRegistrationContext(run: (context: { cwd: string; home: string }) => void) {
  await preparePermissionState();
  const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-registration-review-'));
  try {
    run({ home, cwd: home });
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
}

describe.skipIf(process.platform === 'win32')('exact MCP registration review', () => {
  it('shows a full unauthenticated URL with its query and fragment', async () => {
    await withRegistrationContext((context) => {
      const target = 'https://fixture.invalid/' + 'a'.repeat(1100) + '?variant=2#target';
      const review = prepareMcpRegistrationReview(context, {
        action: 'add',
        name: 'network',
        transport: 'http',
        target,
      });
      expect(review.lines).toContain('Server URL: ' + JSON.stringify(target));
    });
  });

  it('shows complete arguments and each variable-to-reference association', async () => {
    await withRegistrationContext((context) => {
      const command = '/local/' + 'a'.repeat(1100);
      const arg = 'z'.repeat(1100) + ' value ';
      const review = prepareMcpRegistrationReview(context, {
        action: 'add',
        name: 'program',
        transport: 'stdio',
        target: command,
        args: [arg, ''],
        stdioEnvironment: {
          SERVICE_ACCOUNT: '{{secrets.service-account}}',
          OTHER_ACCOUNT: '{{secrets.other-account}}',
        },
      });
      expect(review.lines).toContain('Executable: ' + JSON.stringify(command));
      expect(review.lines).toContain('Argument 1: "' + 'z'.repeat(1100) + '\\u0020value\\u0020"');
      expect(review.lines).toContain('Argument 2: ""');
      expect(review.lines).toContain('Environment "SERVICE_ACCOUNT" = secret "service-account"');
      expect(review.lines).toContain('Environment "OTHER_ACCOUNT" = secret "other-account"');
    });
  });

  it.each(['?view=2', '#details', '?', '#'])(
    'validates the retained Bearer against a changed destination ending in %s',
    async (suffix) => {
      await withRegistrationContext((context) => {
        const url = 'https://fixture.invalid/mcp';
        prepareMcpRegistration(context, {
          action: 'add',
          registration: {
            name: 'fixture',
            transport: 'http',
            url,
            auth: { mode: 'bearer', secret: 'team-ref' },
          },
        }).publish();
        const request = {
          action: 'edit',
          selection: { source: 'operator', namespace: 'fixture' },
          target: url + suffix,
        } as const;
        expect(() => prepareMcpRegistrationReview(context, request)).toThrow(
          McpBearerEndpointError,
        );
        expect(
          prepareMcpRegistrationReview(context, { ...request, bearerSecret: null }).lines,
        ).toContain('Server URL: ' + JSON.stringify(request.target));
      });
    },
  );

  it('refuses URL credential fields even when their names are percent encoded', async () => {
    await withRegistrationContext((context) => {
      expect(() =>
        prepareMcpRegistrationReview(context, {
          action: 'add',
          name: 'network',
          transport: 'http',
          target: 'https://fixture.invalid/mcp?%74oken=fixture-opaque',
        }),
      ).toThrow('Use named MCP secret references for credentials.');
    });
  });
});
