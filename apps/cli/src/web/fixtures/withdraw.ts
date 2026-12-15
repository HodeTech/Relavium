import { basename, dirname } from 'node:path';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { preparePermissionState } from '../../engine/tool-host/fs-native-metadata.js';
import { loadInitialChatConfig } from '../../chat/chat-http.js';
import { createStartingModeRuntime } from '../../chat/starting-mode.js';
import { networkAutoPermission, withdrawNetworkAuto } from '../../mcp/network-permission.js';
import { pageSettings } from '../page-permissions.js';
import { projectSearch, prepareSearchChoice } from '../project-search.js';

// Use only the temporary operator and project owned by the parent test.
// No registration or credential is needed for a restrictive change.
const [home, cwd, operation] = process.argv.slice(2);
const root = realpathSync(tmpdir());
if (
  !home ||
  !cwd ||
  home !== process.env['HOME'] ||
  cwd !== process.cwd() ||
  dirname(realpathSync(home)) !== root ||
  !basename(home).startsWith('relavium-web-home-') ||
  dirname(cwd) !== root ||
  !basename(cwd).startsWith('relavium-web-project-') ||
  realpathSync(home) !== home
)
  throw new Error('Missing isolated Web test directories');
const context = { home, cwd };
const accept = () => undefined;
await preparePermissionState();
switch (operation) {
  case 'search': {
    const selected = projectSearch(context);
    if (!selected.value) throw new Error('Expected a selected route');
    prepareSearchChoice(context, selected.version, null).publish(accept);
    if (projectSearch(context).value) throw new Error('Still selected');
    break;
  }
  case 'page': {
    const { loaded, pages } = await loadInitialChatConfig(context, true);
    const { http } = createStartingModeRuntime(loaded, true, undefined, pages).refreshHttp(cwd);
    pageSettings(context, http, http.domains(), undefined, accept).prepare(
      'docs.example',
      443,
      true,
    )();
    break;
  }
  case 'team': {
    const selected = networkAutoPermission(context, 'team', 'project');
    if (!selected.value) throw new Error('Expected a selected Auto tool');
    withdrawNetworkAuto(context, 'team', 'project', selected.version, accept);
    if (networkAutoPermission(context, 'team', 'project').value) throw new Error('Still automatic');
    break;
  }
  default:
    throw new Error('Unknown test operation');
}
process.stdout.write('withdrawn');
