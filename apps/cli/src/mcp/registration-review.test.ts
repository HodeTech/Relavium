import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  globalConfigPath,
  McpRegistrationCredentialFieldsError,
  prepareMcpRegistration,
} from '../config/write.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { mcpConsentPath } from '../engine/mcp-consent-gate.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { scrubPopupText } from '../popups/popup-text.js';
import { prepareMcpConnectionReview } from './connection-review.js';
import { McpBearerEndpointError } from './endpoint.js';
import { mcpRegistrationNotice, prepareMcpRegistrationReview } from './registration-review.js';

it.each(['remove', 'disable'] as const)(
  'reports all combinations of disk and display outcomes after %s',
  (action) => {
    const verb = action === 'remove' ? 'removed' : 'saved';
    for (const durability of ['confirmed', 'unconfirmed'] as const) {
      for (const cleanupPending of [false, true]) {
        const notice = mcpRegistrationNotice(action, { durability, cleanupPending });
        expect(notice.toLowerCase()).toContain(verb);
        expect(notice.includes('Disk sync')).toBe(durability === 'unconfirmed');
        expect(notice.includes('display cleanup')).toBe(cleanupPending);
        expect(notice.includes('unconfirmed')).toBe(cleanupPending || durability === 'unconfirmed');
      }
    }
  },
);

async function withRegistrationContext(
  run: (context: { cwd: string; home: string }) => void | Promise<void>,
) {
  await preparePermissionState();
  const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-registration-review-'));
  try {
    await run({ home, cwd: home });
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
}

describe.skipIf(process.platform === 'win32')('exact MCP registration review', () => {
  recordingCase(
    'reports a damaged consent log once per local review without treating it as a grant',
    async () => {
      await withRegistrationContext(async (context) => {
        prepareMcpRegistration(context, {
          action: 'add',
          registration: { name: 'sample', transport: 'stdio', command: process.execPath },
        }).publish();
        const noLaunch = (): never => {
          throw new Error('Review cannot start a program');
        };
        const prepare = () =>
          prepareMcpConnectionReview(
            context,
            { source: 'operator', namespace: 'sample' },
            {
              assertAdmitting: () => undefined,
              native: { reserve: noLaunch, observeMcp: noLaunch },
            },
          );
        await verifyRecording(['mcp_consent_unreadable'], async () => {
          const before = await prepare();
          writeFileSync(mcpConsentPath(context.home), '{PRIVATE_INVALID', {
            flag: 'wx',
            mode: 0o600,
          });
          const after = await prepare();
          expect(after.lines).toEqual(before.lines);
          expect(after.lines).not.toContain('A separate device approval matches this program.');
        });
      });
    },
  );

  it('prepares a connection review containing the entire saved destination', async () => {
    await withRegistrationContext(async (context) => {
      const url = 'https://fixture.invalid/' + 'a'.repeat(1100) + '?view=2';
      prepareMcpRegistration(context, {
        action: 'add',
        registration: { name: 'reviewed-target', transport: 'http', url },
      }).publish();
      const review = await prepareMcpConnectionReview(
        context,
        { source: 'operator', namespace: 'reviewed-target' },
        { assertAdmitting: () => undefined },
      );
      expect(review.lines).toContain('Server URL: ' + JSON.stringify(url));
    });
  });

  it.each(['#target', '#token', '#auth', '#/section?view=2', '#label=one%26item%3Dtwo'])(
    'shows the full unauthenticated URL with a query and the fragment %s',
    async (fragment) => {
      await withRegistrationContext((context) => {
        const target = 'https://fixture.invalid/' + 'a'.repeat(1100) + '?variant=2' + fragment;
        const review = prepareMcpRegistrationReview(context, {
          action: 'add',
          name: 'network',
          transport: 'http',
          target,
        });
        expect(review.lines).toContain('Server URL: ' + JSON.stringify(target));
      });
    },
  );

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

  it('losslessly shows safe arguments that look like keyboard instructions', async () => {
    await withRegistrationContext((context) => {
      const args = ['[x]', '[Ctrl+Y]', 'Ctrl/Y', 'Control-n', '^Y', '[😀]\\'];
      const review = prepareMcpRegistrationReview(context, {
        action: 'add',
        name: 'program',
        transport: 'stdio',
        target: '/bin/echo',
        args,
      });
      for (const [index, argument] of args.entries()) {
        const label = 'Argument ' + String(index + 1) + ': ';
        const line = review.lines.find((line) => line.startsWith(label));
        if (line === undefined) throw new Error('Missing argument review.');
        expect(line).not.toBe(label + JSON.stringify(argument));
        expect(scrubPopupText(line)).toBe(line);
        expect(JSON.parse(line.slice(label.length))).toBe(argument);
      }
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

  it.each([
    '?%74oken=fixture-opaque',
    '?%61ccessToken=fixture-opaque',
    '?%61uth=fixture-opaque',
    '#%74oken=fixture-opaque',
    '#%6Bey=fixture-opaque',
    '#%72efreshToken=fixture-opaque',
    '#/section?view=2&%74oken=fixture-opaque',
    '#%74oken%3Dfixture-opaque',
    '#view=2&%61ccessToken%3Dfixture-opaque',
  ])('refuses encoded URL credential fields in %s', async (suffix) => {
    await withRegistrationContext((context) => {
      expect(() =>
        prepareMcpRegistrationReview(context, {
          action: 'add',
          name: 'network',
          transport: 'http',
          target: 'https://fixture.invalid/mcp' + suffix,
        }),
      ).toThrow(McpRegistrationCredentialFieldsError);
    });
  });

  it.each([
    ['stdio', 'command = "/bin/echo"\nargs = ["--token=fixture-opaque"]'],
    ['stdio', 'command = "/bin/echo"\nargs = ["--accessToken", "fixture-opaque"]'],
    ['stdio', 'command = "/bin/echo"\nargs = ["--accessToken=fixture-opaque"]'],
    ['http', 'url = "https://fixture.invalid/mcp?%74oken=fixture-opaque"'],
    ['http', 'url = "https://fixture.invalid/mcp#%74oken=fixture-opaque"'],
  ])('requires repair before exact enable review of legacy %s', async (transport, fields) => {
    await withRegistrationContext((context) => {
      const target = globalConfigPath(context.home);
      mkdirSync(dirname(target), { mode: 0o700 });
      writeFileSync(
        target,
        '[[mcp_servers]]\nname = "fixture"\ndisabled = true\ntransport = "' +
          transport +
          '"\n' +
          fields +
          '\n',
        { mode: 0o600 },
      );
      const selection = { source: 'operator', namespace: 'fixture' } as const;
      expect(() => prepareMcpRegistrationReview(context, { action: 'enable', selection })).toThrow(
        McpRegistrationCredentialFieldsError,
      );
      for (const action of ['disable', 'remove'] as const) {
        const review = prepareMcpRegistrationReview(context, { action, selection });
        expect(review.lines.join('\n')).not.toContain('fixture-opaque');
      }
      prepareMcpRegistrationReview(context, {
        action: 'edit',
        selection,
        ...(transport === 'stdio' ? { args: [] } : { target: 'https://fixture.invalid/mcp' }),
      }).publish();
      expect(
        prepareMcpRegistrationReview(context, { action: 'enable', selection }).lines,
      ).toContain('Registration name: "fixture"');
    });
  });
});
