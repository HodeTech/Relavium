import { SkillNameSchema } from '@relavium/shared';
import { z } from 'zod';

import { HEX_DIGEST, ISO_TIME } from '../permissions/file-state.js';
import { MAX_INSTRUCTION_BYTES } from '../permissions/instruction-file-state.js';
import {
  GLOBAL_INSTRUCTION_PATH,
  GLOBAL_INSTRUCTION_ROOT,
  INSTRUCTION_LAYERS,
  MAX_LEDGER_PATH_LENGTH,
} from './discover.js';

export const MAX_INSTRUCTION_LEDGER_BYTES = 4 * 1024 * 1024;
const MAX_LINE_BYTES = 16 * 1024;
const ENCODER = new TextEncoder();
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const digest = z.string().regex(HEX_DIGEST);
const id = z.string().regex(/^c-[0-9a-f]{8}$/u);
const ts = z.string().regex(ISO_TIME).datetime();
const count = z.number().int().min(1).max(MAX_INSTRUCTION_BYTES);
const how = z.enum(['sheet', 'init', 'trust_command']);
const grantFields = {
  v: z.literal(1),
  id,
  ts,
  layer: z.enum(INSTRUCTION_LAYERS),
  root: digest,
  path: z
    .string()
    .min(1)
    .max(MAX_LEDGER_PATH_LENGTH)
    .refine(
      (path) =>
        !/[\\:\p{Cc}\p{Cf}]/u.test(path) &&
        path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
    ),
  sha256: digest,
  bytes: z.number().int().min(0).max(MAX_INSTRUCTION_BYTES),
  real: digest,
  san: z
    .object({
      tag: count.optional(),
      bidi: count.optional(),
      zero_width: count.optional(),
      format: count.optional(),
      control: count.optional(),
    })
    .strict()
    .optional(),
};

function isGlobalSourceKey(path: string): boolean {
  if (path === GLOBAL_INSTRUCTION_PATH) return true;
  const [home, agents, skills, name, ...parentsAndFile] = path.split('/');
  const file = parentsAndFile.at(-1);
  if (
    home === '~' &&
    agents !== '.relavium' &&
    agents !== '.git' &&
    /\.(?:md|markdown|txt)$/iu.test(path) &&
    (agents !== '.agents' || skills !== 'skills')
  )
    return true;
  return (
    home === '~' &&
    agents === '.agents' &&
    skills === 'skills' &&
    SkillNameSchema.safeParse(name).success &&
    file !== undefined &&
    /\.(?:md|markdown|txt)$/iu.test(file)
  );
}
const record = z
  .discriminatedUnion('kind', [
    z.object({ ...grantFields, kind: z.literal('approved'), how }).strict(),
    z
      .object({
        ...grantFields,
        kind: z.literal('auto_accept'),
        base: digest,
        drift: z.number().int().min(0).max(1_000),
      })
      .strict(),
    z.object({ ...grantFields, kind: z.literal('notify_only') }).strict(),
    z.object({ v: z.literal(1), ts, kind: z.literal('revoke'), revoked: id }).strict(),
  ])
  .superRefine((line, context) => {
    if (line.kind === 'revoke') return;
    const global = line.layer === 'global';
    if (
      global !== (line.root === GLOBAL_INSTRUCTION_ROOT) ||
      (global && !isGlobalSourceKey(line.path)) ||
      (global && line.kind === 'auto_accept') ||
      (!global && line.kind === 'notify_only')
    ) {
      context.addIssue({
        code: 'custom',
        message: 'The instruction layer and scope do not match.',
      });
    }
  });

export type InstructionLedgerRecord = z.infer<typeof record>;
export type InstructionApproval = Extract<InstructionLedgerRecord, { kind: 'approved' }>;
export type InstructionAutoAcceptance = Extract<InstructionLedgerRecord, { kind: 'auto_accept' }>;
export type InstructionNotice = Extract<InstructionLedgerRecord, { kind: 'notify_only' }>;
type Grant = Exclude<InstructionLedgerRecord, { kind: 'revoke' }>;

export interface InstructionLedgerKey {
  readonly root: string;
  readonly path: string;
}

export interface SavedInstructionConsent {
  readonly approvals: readonly InstructionApproval[];
  readonly baseline: InstructionApproval | undefined;
  readonly autoAcceptances: readonly InstructionAutoAcceptance[];
  readonly lastNotice: InstructionNotice | undefined;
  /** Includes shadowed auto acceptances so that a withdrawal cannot uncover older permissions. */
  readonly withdrawableIds: readonly string[];
}

export interface FoldedInstructionLedger {
  readonly byKey: ReadonlyMap<string, SavedInstructionConsent>;
  readonly usedIds: ReadonlySet<string>;
  readonly withdrawableCount: number;
}

interface PositionedGrant {
  readonly line: Grant;
  readonly index: number;
  readonly timestamp: string;
}

export function instructionLedgerKey({ root, path }: InstructionLedgerKey): string {
  return `${root}/${path}`;
}

function timeKey(value: string): string {
  const fraction = value.indexOf('.');
  const digits = fraction === -1 ? '' : value.slice(fraction + 1, -1);
  return `${value.slice(0, 19)}.${digits.padEnd(9, '0')}`;
}

export function compareInstructionTimes(a: string, b: string): number {
  const left = timeKey(a);
  const right = timeKey(b);
  return left === right ? 0 : left > right ? 1 : -1;
}

function consentFor(
  grants: readonly PositionedGrant[],
  revoked: ReadonlySet<string>,
): SavedInstructionConsent {
  const ordered = grants.toSorted((a, b) =>
    a.timestamp === b.timestamp ? a.index - b.index : a.timestamp < b.timestamp ? -1 : 1,
  );
  const approvals: InstructionApproval[] = [];
  const withdrawableIds: string[] = [];
  let generation: PositionedGrant | undefined;
  let baseline: InstructionApproval | undefined;
  let lastNotice: InstructionNotice | undefined;
  let lastApprovedPosition = -1;
  for (const item of ordered) {
    const { line } = item;
    if (line.kind === 'approved') lastApprovedPosition = Math.max(lastApprovedPosition, item.index);
    if (revoked.has(line.id)) continue;
    if (line.kind === 'notify_only') {
      lastNotice = line;
      continue;
    }
    withdrawableIds.push(line.id);
    if (line.kind === 'approved') {
      approvals.push(line);
      baseline = line;
      generation = item;
    }
  }
  const autoAcceptances: InstructionAutoAcceptance[] = [];
  if (baseline !== undefined && generation !== undefined) {
    for (const { line, index, timestamp } of ordered) {
      if (
        line.kind === 'auto_accept' &&
        !revoked.has(line.id) &&
        index > lastApprovedPosition &&
        timestamp >= generation.timestamp &&
        line.base === baseline.sha256 &&
        line.real === baseline.real
      )
        autoAcceptances.push(line);
    }
  }
  return { approvals, baseline, autoAcceptances, lastNotice, withdrawableIds };
}

/** Validate every complete frame before any approval can be observed. */
export function foldInstructionLedger(bytes: Uint8Array): FoldedInstructionLedger | undefined {
  if (bytes.byteLength > MAX_INSTRUCTION_LEDGER_BYTES) return undefined;
  const usedIds = new Set<string>();
  const revoked = new Set<string>();
  const grants = new Map<string, PositionedGrant>();
  if (bytes.byteLength !== 0) {
    if (bytes[0] !== 0x0a || bytes.at(-1) !== 0x0a) return undefined;
    let start = 0;
    while (start < bytes.length) {
      if (bytes[start] !== 0x0a) return undefined;
      const end = bytes.indexOf(0x0a, start + 1);
      if (end <= start + 1 || end - start - 1 > MAX_LINE_BYTES) return undefined;
      let raw: unknown;
      try {
        raw = JSON.parse(UTF8.decode(bytes.subarray(start + 1, end)));
      } catch {
        return undefined;
      }
      const parsed = record.safeParse(raw);
      if (!parsed.success) return undefined;
      const line = parsed.data;
      if (line.kind === 'revoke') {
        usedIds.add(line.revoked);
        revoked.add(line.revoked);
      } else {
        usedIds.add(line.id);
        const seen = grants.get(line.id);
        if (seen === undefined)
          grants.set(line.id, { line, index: start, timestamp: timeKey(line.ts) });
        else if (JSON.stringify(seen.line) !== JSON.stringify(line)) return undefined;
      }
      start = end + 1;
    }
  }

  const history = new Map<string, PositionedGrant[]>();
  for (const item of grants.values()) {
    const key = instructionLedgerKey(item.line);
    const group = history.get(key);
    if (group === undefined) history.set(key, [item]);
    else group.push(item);
  }

  const byKey = new Map<string, SavedInstructionConsent>();
  let withdrawableCount = 0;
  for (const [key, list] of history) {
    const folded = consentFor(list, revoked);
    if (folded.withdrawableIds.length === 0 && folded.lastNotice === undefined) continue;
    byKey.set(key, folded);
    withdrawableCount += folded.withdrawableIds.length;
  }
  return { byKey, usedIds, withdrawableCount };
}

export function frameInstructionRecord(line: InstructionLedgerRecord): Uint8Array | undefined {
  const parsed = record.safeParse(line);
  if (!parsed.success) return undefined;
  const bytes = ENCODER.encode(`\n${JSON.stringify(parsed.data)}\n`);
  return bytes.length <= MAX_LINE_BYTES + 2 ? bytes : undefined;
}

/** A writer uses toISOString's 24-character form; reserve that exact record size per live ID. */
export const INSTRUCTION_WITHDRAWAL_BYTES = ENCODER.encode(
  '\n{"v":1,"ts":"2026-01-01T00:00:00.000Z","kind":"revoke","revoked":"c-00000000"}\n',
).length;
