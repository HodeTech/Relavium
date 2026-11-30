import { lstatSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

import { sanitizeModelBoundText } from '@relavium/shared';

import { failCheck, okCheck, warnCheck, type DoctorCheck } from '../chat/doctor.js';
import type { InstructionSession } from '../chat/instruction-session.js';
import { canonicalProjectPath, globalConfigDir } from '../config/paths.js';
import type { ResolvedInstructionsConfig } from '../config/resolve.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { isWithinFsRoot } from '../engine/tool-host/fs-policy.js';
import { redactSourceExcerpt, sanitizeUntrustedInline } from '../render/sanitize.js';
import { compileIgnore } from '../render/tui/gitignore.js';
import { scanSkills } from '../skills/scan.js';
import { listSkillFiles } from '../skills/files.js';
import { settledSkill } from '../skills/inventory.js';
import {
  discoverInstructions,
  GLOBAL_INSTRUCTION_ROOT,
  INSTRUCTION_SKIP_LABEL,
  type InstructionSource,
} from './discover.js';
import { InstructionLedger } from './ledger.js';
import { MAX_INSTRUCTION_LEDGER_BYTES } from './ledger-records.js';
import { projectFacts, readProjectFact, type ProjectFacts } from './project-facts.js';

const LABELS = {
  sources: 'Instruction sources',
  size: 'Instruction budget',
  references: 'Project references',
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
  return sanitizeUntrustedInline(
    sanitizeModelBoundText(redactSourceExcerpt(value), { singleLine: true }).text,
  );
}

const PROJECT_REFERENCE = /^(?:\.{1,2}\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\/?$/u;

function relativeReference(text: string): boolean {
  return (
    PROJECT_REFERENCE.test(text) &&
    (text.includes('/') ||
      /\.[A-Za-z0-9]+$/u.test(text) ||
      /^(?:Makefile|README|LICENSE)$/u.test(text))
  );
}

function missingReferences(
  source: InstructionSource,
  facts: Pick<ProjectFacts, 'scripts' | 'makeTargets'>,
  missingPath: (source: InstructionSource, candidate: string) => boolean,
): readonly string[] {
  const unknown = new Set<string>();
  const snippets = redactSourceExcerpt(source.normalizedText).matchAll(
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
    if (snippet[1] !== undefined && relativeReference(command) && missingPath(source, command))
      unknown.add(safe(command));
    if (unknown.size >= 5) break;
  }
  return [...unknown];
}

function skillDiagnostics(
  scanned: ReturnType<typeof scanSkills>,
  session: InstructionSession | undefined,
  maxFileTokens: number,
): readonly string[] {
  const results = [...scanned.skills, ...scanned.rules];
  const invalid = results.filter(
    (item) => item.status === 'skipped' && item.reason === 'bad_header',
  );
  const first = invalid[0];
  const reason = first?.status === 'skipped' ? first.fault : undefined;
  const label = typeof reason === 'string' ? reason : reason?.fault;
  const count = invalid.length + scanned.invalidSkillNames;
  const checked = scanned.skills.filter((entry) => entry.status === 'checked');
  const shadowed = scanned.skills.filter((entry) => entry.status === 'shadowed').length;
  const ignored = checked.filter(({ header }) => header.ignoredAllowedTools).length;
  const large = results.filter(
    (entry) => entry.status === 'checked' && entry.source.tokens > maxFileTokens * 0.7,
  ).length;
  const scripts = checked.some((entry) =>
    listSkillFiles(settledSkill(entry, false)).some(({ script }) => script),
  );
  const facts = session?.facts().skills;
  const includes = session?.loader.current()?.includeIssues ?? 0;
  return [
    ...(count === 0
      ? []
      : [`${count} invalid${label === undefined ? '' : ` (${label.replaceAll('_', ' ')})`}`]),
    ...(shadowed === 0 ? [] : [`${shadowed} shadowed`]),
    ...(ignored === 0 ? [] : [`allowed-tools ignored in ${ignored}`]),
    ...(large === 0 ? [] : [`${large} near the per-file token limit`]),
    ...(scripts ? ['skill scripts listed in /skills'] : []),
    ...((facts?.shortened ?? 0) > 0 ? [`${facts?.shortened} descriptions shortened`] : []),
    ...((facts?.omitted ?? 0) > 0 ? [`${facts?.omitted} catalog entries omitted`] : []),
    ...(includes > 0 ? [`${includes} includes could not load`] : []),
    ...(scanned.skillsLimited || scanned.rulesLimited ? ['scan limit reached'] : []),
  ];
}

/** Quick /doctor work. It reads checked local files and never opens a consent prompt. */
export function checkInstructions(options: {
  readonly cwd: string;
  readonly home: string;
  readonly config: ResolvedInstructionsConfig;
  readonly session?: InstructionSession | undefined;
  readonly skillsEnabled?: boolean | undefined;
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
  const snapshot = session?.loader.current();
  const found = snapshot?.entries.length ?? files.length;
  const sessionSkipped =
    snapshot?.entries.flatMap((entry) =>
      entry.status === 'skipped' ? [{ path: entry.source.path, reason: entry.reason }] : [],
    ) ?? skipped;
  const firstSkipped = sessionSkipped[0];
  const loaded = session?.facts().instructions.sources;
  const items: DoctorCheck[] = [
    check(
      'sources',
      firstSkipped === undefined ? 'ok' : 'warn',
      found === 0
        ? 'none found'
        : `${String(found)} found${loaded === undefined ? '' : `, ${String(loaded)} loaded`}${firstSkipped === undefined ? '' : `, ${String(sessionSkipped.length)} skipped (${safe(firstSkipped.path)} · ${INSTRUCTION_SKIP_LABEL[firstSkipped.reason]})`}`,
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
  let pathChecksLeft = 64;
  if (root.via !== 'none' && sources.some((source) => source.layer !== 'global')) {
    const facts = [
      projectFacts(root.root, home),
      ...(root.cwd === root.root ? [] : [projectFacts(root.cwd, home)]),
    ];
    const offered = {
      scripts: new Set(facts.flatMap(({ scripts }) => [...scripts])),
      makeTargets: new Set(facts.flatMap(({ makeTargets }) => [...makeTargets])),
    };
    const state = canonicalProjectPath(globalConfigDir(home));
    const checked = new Map<string, boolean>();
    const missingPath = (source: InstructionSource, name: string): boolean => {
      if (state === undefined || isAbsolute(name)) return false;
      const candidate = resolve(root.root, dirname(source.path), name);
      if (!isWithinFsRoot(root.root, candidate) || isWithinFsRoot(state, candidate)) return false;
      const memo = checked.get(candidate);
      if (memo !== undefined) return memo;
      if (pathChecksLeft === 0) return false;
      pathChecksLeft -= 1;
      const real = canonicalProjectPath(candidate);
      let missing = false;
      if (real !== undefined && isWithinFsRoot(root.root, real) && !isWithinFsRoot(state, real)) {
        try {
          missing = lstatSync(real, { throwIfNoEntry: false }) === undefined;
        } catch {
          // Unavailable metadata does not establish that the reference is missing.
        }
      }
      checked.set(candidate, missing);
      return missing;
    };
    for (const source of sources) {
      if (source.layer === 'global') continue;
      for (const name of missingReferences(source, offered, missingPath))
        if (stale.size < 5) stale.add(name);
      if (stale.size === 5) break;
    }
  }
  items.push(
    check(
      'references',
      stale.size === 0 ? 'ok' : 'warn',
      stale.size !== 0
        ? `not found: ${[...stale].join(', ')}`
        : pathChecksLeft === 0
          ? 'no unresolved references in the checked sample'
          : 'no unresolved project references',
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
  const ignored = compileIgnore(gitignore);
  const notIgnored = local.find((file) => !ignored.ignores(file.path, false));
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
  const enabled =
    options.skillsEnabled ??
    (session?.option.mode !== undefined ? session.option.skills?.enabled === true : true);
  const inspected = enabled ? scanSkills(root, home) : undefined;
  const any = (inspected?.skills.length ?? 0) + (inspected?.rules.length ?? 0);
  const notes =
    inspected === undefined ? [] : skillDiagnostics(inspected, session, config.maxFileTokens);
  items.push(
    check(
      'headers',
      notes.length > 0 ? 'warn' : 'ok',
      !enabled
        ? 'Skills and rules are off'
        : any === 0 && notes.length === 0
          ? 'no rule or skill headers to check'
          : [
              `${inspected?.skills.length ?? 0} skills · ${inspected?.rules.length ?? 0} rules`,
              ...notes,
            ].join(' · '),
    ),
  );
  if (log.kind === 'unavailable')
    items.push(check('consent-log', 'fail', 'the log could not be read'));
  else {
    const share = Math.floor((log.bytes * 100) / MAX_INSTRUCTION_LEDGER_BYTES);
    items.push(check('consent-log', share >= 75 ? 'warn' : 'ok', `${String(share)}% full`));
  }
  return items;
}
