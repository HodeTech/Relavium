import { SESSION_EXPORT_REVIEW_NOTICE } from '../chat/export.js';

// This command hint belongs to the two human shell drivers only.
export const PLAIN_SESSION_EXPORT_NOTICE =
  SESSION_EXPORT_REVIEW_NOTICE.trimEnd() +
  ' ' +
  'Chat approvals do not transfer. Check imported providers with `relavium provider explain <provider>` and choose an active workflow model in the YAML.' +
  '\n';
