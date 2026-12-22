import { classified } from '../diagnostics/source.js';
import { ConfigError } from './errors.js';
import {
  ConfigRevisionChangedError,
  ConfigWriteSizeError,
  ConfigWriteRefusedError,
  RepositoryConfigTargetError,
} from './write.js';

/** Called by admitted config actions. A changed comparison asks the person to review again. */
export function configurationFailure(error: unknown, phase: 'prepare' | 'publish') {
  if (error instanceof ConfigRevisionChangedError) return;
  if (error instanceof ConfigWriteRefusedError || error instanceof RepositoryConfigTargetError)
    classified('access_failed', error);
  else if (
    phase === 'prepare' &&
    error instanceof ConfigError &&
    !(error instanceof ConfigWriteSizeError)
  )
    classified('configuration_invalid', error);
  else classified('configuration_unsaved', error);
}
