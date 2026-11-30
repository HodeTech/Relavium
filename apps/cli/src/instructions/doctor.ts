import { sanitizeModelBoundText } from '@relavium/shared';

import { failCheck, okCheck, warnCheck, type DoctorCheck } from '../chat/doctor.js';
import type { InstructionSession } from '../chat/instruction-session.js';
import type { ResolvedInstructionsConfig } from '../config/resolve.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import {
  discoverInstructions,
  GLOBAL_INSTRUCTION_ROOT,
  type InstructionSource,
} from './discover.js';
import { InstructionLedger } from './ledger.js';
import { MAX_INSTRUCTION_LEDGER_BYTES } from './ledger-records.js';
import { projectFacts, readProjectFact, type ProjectFacts } from './project-facts.js';

const LABELS = {
  sources: 'Instruction sources',
  size: 'Instruction budget',
  references: 'Command references',
  hidden: 'Invisible characters',
  duplicates: 'Duplicate files',
  symlinks: 'Linked targets',
  'local-ignored': 'Local files are ignored',
  baselines: 'Approved copies',
  headers: 'Rule and skill headers',
  'consent-log': 'Approval log',
} as const;

function check(
  id: keyof typeof LABELS,
  status: 'ok' | 'warn' | 'fail',
  detail: string,
): DoctorCheck {
  const result = status === 'ok' ? okCheck : status === 'warn' ? warnCheck : failCheck;
  return result(`instructions-${id}`, LABELS[id], detail);
}

function safe(value: string): string {
  return sanitizeUntrustedInline(sanitizeModelBoundText(value, { singleLine: true }).text);
}

function missingReferences(
  source: InstructionSource,
  facts: Pick<ProjectFacts, 'scripts' | 'makeTargets'>,
): readonly string[] {
  const unknown = new Set<string>();
  const snippets = source.normalizedText.matchAll(
    /`([^`\r\n]{1,256})`|^[\t ]*\$[\t ]+([^\r\n]{1,256})/gmu,
  );
  for (const snippet of snippets) {
    const command = (snippet[1] ?? snippet[2] ?? '').trim();
    const script = /^(pnpm|yarn|npm|bun)\s+(?:(run)\s+)?([a-z0-9:_-]{1,32})(?=\s|$)/u.exec(command);
    const target = /^make\s+([a-z0-9_-]{1,32})(?=\s|$)/u.exec(command)?.[1];
    if (target !== undefined && !facts.makeTargets.has(target)) unknown.add(`make ${target}`);
    const name = script?.[3];
    if (
      script !== null &&
      name !== undefined &&
      (script[2] !== undefined || name === 'test' || script[1] !== 'npm') &&
      !facts.scripts.has(name) &&
      !['install', 'exec', 'dlx', 'add', 'remove', 'run'].includes(name)
    )
      unknown.add(`${script[1] ?? ''} ${script[2] === undefined ? '' : 'run '}${name}`);
    if (unknown.size >= 5) break;
  }
  return [...unknown];
}

function localIgnored(path: string, text: string): boolean {
  let ignored = false;
  for (const input of text.split('\n')) {
    const line = input.trim();
    if (line === '' || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    const rule = negate ? line.slice(1) : line;
    if (
      rule === 'AGENTS.local.md' ||
      rule === '**/AGENTS.local.md' ||
      rule === `/${path}` ||
      rule === path
    )
      ignored = !negate;
  }
  return ignored;
}

/** Quick /doctor work. It reads checked local files and never opens a consent prompt. */
export function checkInstructions(options: {
  readonly cwd: string;
  readonly home: string;
  readonly config: ResolvedInstructionsConfig;
  readonly session?: InstructionSession | undefined;
}): readonly DoctorCheck[] {
  const { cwd, home, config, session } = options;
  if (!config.enabled || session?.option.mode === 'off')
    return Object.entries(LABELS).map(([id, label]) =>
      okCheck(`instructions-${id}`, label, 'instruction loading is off'),
    );

  const root = resolveWorkRoot(cwd, home);
  const files = discoverInstructions(root, home, config).files;
  const sources = files.filter((file) => file.kind === 'source');
  const skipped = files.filter((file) => file.kind === 'skipped');
  const loaded = session?.facts().instructions.sources;
  const items: DoctorCheck[] = [
    check(
      'sources',
      skipped.length > 0 ? 'warn' : 'ok',
      files.length === 0
        ? 'none found'
        : `${String(files.length)} found${loaded === undefined ? '' : `, ${String(loaded)} loaded`}${skipped.length === 0 ? '' : `, ${String(skipped.length)} skipped (${safe(skipped[0]?.path ?? '')})`}`,
    ),
  ];

  const oversize =
    sources.find((file) => file.tokens > config.maxFileTokens) ??
    skipped.find((file) => file.reason === 'too_large');
  const total = sources.reduce((sum, file) => sum + file.tokens, 0);
  items.push(
    check(
      'size',
      oversize !== undefined || total > config.maxTokens ? 'warn' : 'ok',
      oversize !== undefined
        ? `${safe(oversize.path)} exceeds the per-file limit`
        : `${String(total)} / ${String(config.maxTokens)} estimated tokens`,
    ),
  );

  const stale = new Set<string>();
  if (root.via !== 'none' && sources.some((source) => source.layer !== 'global')) {
    const facts = [
      projectFacts(root.root, home),
      ...(root.cwd === root.root ? [] : [projectFacts(root.cwd, home)]),
    ];
    const offered = {
      scripts: new Set(facts.flatMap(({ scripts }) => [...scripts])),
      makeTargets: new Set(facts.flatMap(({ makeTargets }) => [...makeTargets])),
    };
    for (const source of sources) {
      if (source.layer === 'global') continue;
      for (const name of missingReferences(source, offered)) if (stale.size < 5) stale.add(name);
      if (stale.size === 5) break;
    }
  }
  items.push(
    check(
      'references',
      stale.size === 0 ? 'ok' : 'warn',
      stale.size === 0
        ? 'no unresolved command references'
        : `not defined: ${[...stale].join(', ')}`,
    ),
  );
  const hidden = sources.reduce(
    (sum, file) => sum + file.model.findings.reduce((n, finding) => n + finding.count, 0),
    0,
  );
  items.push(
    check(
      'hidden',
      hidden === 0 ? 'ok' : 'warn',
      hidden === 0 ? 'none found' : `${String(hidden)} escaped or removed characters`,
    ),
  );
  const duplicate = sources.length - new Set(sources.map(({ sha256 }) => sha256)).size;
  items.push(
    check(
      'duplicates',
      duplicate === 0 ? 'ok' : 'warn',
      duplicate === 0 ? 'no byte-identical sources' : `${String(duplicate)} duplicate sources`,
    ),
  );
  const outside = skipped.find((file) => file.reason === 'outside_root');
  items.push(
    check(
      'symlinks',
      outside === undefined ? 'ok' : 'warn',
      outside === undefined
        ? 'no refused targets'
        : `${safe(outside.path)} is outside the allowed paths`,
    ),
  );
  const local = files.filter((file) => file.layer === 'local');
  const gitignore =
    local.length === 0 ? '' : (readProjectFact(root.root, home, '.gitignore') ?? '');
  const notIgnored = local.find((file) => !localIgnored(file.path, gitignore));
  items.push(
    check(
      'local-ignored',
      notIgnored === undefined ? 'ok' : 'warn',
      notIgnored === undefined
        ? 'no local file needs an ignore rule'
        : `${safe(notIgnored.path)} has no matching .gitignore entry`,
    ),
  );

  const ledger = new InstructionLedger(home);
  const log = ledger.read();
  let missing = false;
  if (log.kind === 'ready') {
    for (const { baseline } of log.state.byKey.values()) {
      if (
        baseline !== undefined &&
        (baseline.root === root.key || baseline.root === GLOBAL_INSTRUCTION_ROOT) &&
        ledger.readBaseline(baseline.sha256, false) === undefined
      ) {
        missing = true;
        break;
      }
    }
  }
  items.push(
    check(
      'baselines',
      missing ? 'warn' : 'ok',
      missing ? 'an approved copy is missing or unreadable' : 'no missing approved copies found',
    ),
  );
  items.push(check('headers', 'ok', 'no rule or skill headers to check'));
  if (log.kind === 'unavailable')
    items.push(check('consent-log', 'fail', 'the log could not be read'));
  else {
    const share = Math.floor((log.bytes * 100) / MAX_INSTRUCTION_LEDGER_BYTES);
    items.push(check('consent-log', share >= 75 ? 'warn' : 'ok', `${String(share)}% full`));
  }
  return items;
}
