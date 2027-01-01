/** A companion is opt-in and has no launch authority. Its location
 * always comes from the selected workflow, never the JSON. */
import { lstatSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { reviewProcedure } from '@relavium/authoring';
import { WORKFLOW_CASE_BYTES } from '@relavium/shared';
import { scrubSecrets } from '@relavium/llm';

import { openCompositionCatalog } from '../workflows/catalog.js';
import { loadNativeMetadataWriteAdapter } from '../engine/tool-host/fs-native-metadata.js';
import { observePathIdentity, samePathIdentity } from '../run-core/artifact-identity.js';
import { CliError } from '../process/errors.js';
import { authoredFileName, isWindowsDeviceName } from './authoring.js';
import { publishDraftFile, type DraftHostOptions } from './draft.js';

function changed(): never {
  throw new CliError(
    'invalid_invocation',
    'Check the workflow, companion and project. Review the current files again.',
  );
}

export function validProcedureId(id: string) {
  return (
    id.length <= 48 &&
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(id) &&
    !isWindowsDeviceName(id) &&
    !Object.hasOwn(Object.prototype, id) &&
    id !== 'prototype'
  );
}

/** A new file must be readable under the same catalog rules as its companion. */
export function checkProcedureCatalog(options: DraftHostOptions, id: string, initializing = false) {
  options.assertAdmitting?.();
  const files = openCompositionCatalog(options.cwd, options.home, 'procedure');
  if ((!initializing && files.hasWorkflow(id)) || !files.current()) return changed();
  return files.current;
}

function pinned(options: DraftHostOptions, id: string) {
  options.assertAdmitting?.();
  if (!validProcedureId(id)) return changed();
  const files = openCompositionCatalog(options.cwd, options.home, 'procedure');
  const path = files.lookup(id);
  if (path !== join(files.root, '.relavium', 'workflows', authoredFileName('workflow', id)))
    return changed();
  const file = files.read(path, 'workflow', 262144);
  if (scrubSecrets(file.text) !== file.text || !files.current()) return changed();
  const directory = observePathIdentity(dirname(path), 'directory');
  const sibling = join(directory.path, id + '.relavium.cases.json');
  return { files, file, directory, sibling };
}

export function openProcedure(options: DraftHostOptions, id: string, loadCases: boolean) {
  const { files, file, directory, sibling } = pinned(options, id);
  const cases = loadCases ? files.read(sibling, 'workflow', WORKFLOW_CASE_BYTES).text : undefined;
  if (cases !== undefined) {
    if (scrubSecrets(cases) !== cases || reviewProcedure(file.text, cases).suite.workflow !== id)
      return changed();
  }
  if (!files.current()) return changed();
  return {
    source: file.text,
    path: file.location,
    cases,
    current: files.current,
    identity: file.identity,
    parent: directory,
  };
}

export function planCaseSave(options: DraftHostOptions, id: string, source: string, cases: string) {
  const original = pinned(options, id);
  if (scrubSecrets(cases) !== cases || reviewProcedure(source, cases).suite.workflow !== id)
    return changed();
  const workspace = observePathIdentity(options.cwd, 'directory');
  const destination = original.sibling;
  const check = () => {
    if (options.canSave?.() === false)
      throw new CliError('invalid_invocation', 'Switch out of Plan mode to save examples.');
    const now = pinned(options, id);
    if (
      now.file.text !== source ||
      now.file.identity !== original.file.identity ||
      !samePathIdentity(workspace, observePathIdentity(options.cwd, 'directory')) ||
      !samePathIdentity(original.directory, now.directory) ||
      now.sibling !== destination ||
      lstatSync(destination, { throwIfNoEntry: false }) !== undefined
    )
      changed();
  };
  check();
  let used = false;
  return {
    display: relative(options.cwd, destination),
    cases,
    publish: async (signal: AbortSignal) => {
      signal.throwIfAborted();
      if (used) return changed();
      used = true;
      const adapter = await loadNativeMetadataWriteAdapter();
      if (typeof adapter.preparePrivateNewMetadata !== 'function') return changed();
      const published = await publishDraftFile(adapter, destination, cases, options, signal, () => {
        signal.throwIfAborted();
        check();
      });
      const result = openProcedure(options, id, true);
      if (
        result.identity !== original.file.identity ||
        result.source !== source ||
        result.cases !== cases ||
        !samePathIdentity(observePathIdentity(destination, 'file'), published)
      )
        return changed();
      return result;
    },
  };
}
