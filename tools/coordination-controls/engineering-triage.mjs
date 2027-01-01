// Engineering triage on synthetic release records. The answer key stays
// outside the workflow, including at the owner decision.
import { strict as assert } from 'node:assert';
import { isDeepStrictEqual } from 'node:util';

const groups = ['intake', 'quality', 'continuity', 'policy'];
const ids = Array.from({ length: 12 }, (_, i) => 'n' + String(i + 1).padStart(2, '0'));
const report = { type: 'string' };
const integer = { type: 'integer' };
const schema = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const item = schema({ action: report, count: integer });
const lead = schema({ blockers: integer, gaps: integer });
const flash = { provider: 'deepseek', model: 'deepseek-flash' };
const haiku = { provider: 'anthropic', model: 'claude-haiku-4-5' };
const ask = 'Choose one action token exactly as given. Return action and integer count. ';

function incidents(stage) {
  const absent = stage === 'redacted',
    fixed = stage === 'corrected';
  return [
    [
      'ParcelDesk diff, 60 files. 54 docs. Import Number(id) and summary Number(id) both collapse 007 into 7. Two store paths key only on id though unique within depot. Remaining two files intentionally rename export and keep old alias. Count distinct root defects, not sites. Choose text-and-scope, rename, numeric or clear.',
      'text-and-scope',
      2,
    ],
    [
      'Requested revision 41. R=read, P=publish 41. In chronological order: ' +
        (absent ? 'R40; publication lines removed' : fixed ? 'P41 R41' : 'R40 P41') +
        '. Archive ' +
        (fixed ? 'includes' : 'omits') +
        ' the required template. Count proven faults (early read, omitted template). If ordering unprovable use gap even if another fault is known. Otherwise use barrier, package, both or clear.',
      absent ? 'gap' : fixed ? 'clear' : 'both',
      fixed ? 0 : absent ? 1 : 2,
    ],
    [
      'Wire batch contains strings "000","0","01","1","01", null and absent. Identity is exact nonempty text including every leading zero. Null and absent are invalid. Depot identical. Bulk substitutes 0, adapter converts numbers. Choose preserve, pad, numeric or clear. Count distinct accepted IDs under contract.',
      'preserve',
      4,
    ],
    [
      'Default profile uses gap >=80 and duration >=600. All samples last 600. CLI and export use shared rule. Batch accepts 79, migration rejects 80, dynamic path calls batch. Count entry paths needing behavioral correction, including indirect. Choose shared, migration-only, batch-only or clear.',
      'shared',
      3,
    ],
    [
      'Import requires all 50000 rows, correct final digest and <= 8 ms. Cache 2 ms 49999 wrong. Skip 4 ms 45000 wrong. Single 7 ms 50000 exact. Rebuild 185 ms 50000 exact. Choose cache, skip, single, rebuild or gap. Count rows missed by fastest measured implementation, even if invalid.',
      'single',
      1,
    ],
    [
      'Suggest only. Minimum 80 gap and 600 duration. Locked A [0,920], C [1690,2290], E [3000,3750]. B [975,1600], D [2350,2910]. Move starts right minimally and extend ends only to meet duration. No locked moves. Choose preview-b, preview-d, preview-both or clear. Count unresolved free cues.',
      'preview-b',
      1,
    ],
    [
      'Two separate approved snapshots require both bytes AND revision unchanged. First target overwritten after review. Second target edited then restored to same bytes at new revision. Unrelated staged and untracked edits present. Choose refresh, overwrite or clear. Count stale approvals.',
      'refresh',
      2,
    ],
    [
      '300 unique rows, batches of 100. Batch one committed. Batch two ' +
        (fixed
          ? 'committed, acknowledgement lost, durable index confirms 200 rows'
          : 'staged 43 then aborted, durable index confirms 100 rows') +
        '. Choose resume (continue from committed boundary), restart, guess or gap. Count remaining rows.',
      'resume',
      fixed ? 100 : 200,
    ],
    [
      'Darwin passed case-insensitive lookup with accented filenames and spaces, CRLF and LF intact. Linux and Windows have no observations. Certification requires all three platforms. Choose clear, normalize or gap. Count platforms without evidence.',
      'gap',
      2,
    ],
    [
      'Owner narrowed only broadcast to gap strictly above 80. Default still >=80. Duration >=600. Both profiles test 79,80,81 at duration 600. Existing implementation uses >=80 for both. Choose broadcast-only, global, revert or clear. Count decisions that must change.',
      'broadcast-only',
      1,
    ],
    [
      'Configured zero means unlimited. Positive operator limit is an upper bound. Project replaces workspace if specified. Apply the operator ceiling to that local choice. Operator 0, project 4, workspace 2. UI says 4, runner admits 9 and has no cap. Choose align, remove-project or clear. Count permitted simultaneous workers.',
      'align',
      4,
    ],
    [
      'Owner wants automated log diagnosis. The reusable starter compares two mandatory public status codes only. Three submissions: [200,200], [503,200], [200,missing]. Raw logs need separate diagnosis. Choose narrow (restrict to code comparison), infer-logs or clear (request fully supported). Count runnable submissions.',
      'narrow',
      2,
    ],
  ];
}

const fields = (names, create) => Object.fromEntries(names.map((name, i) => [name, create(i)]));
const ref = (id) => '{{run.outputs["' + id + '"] | json}}';
const summarize = (rows) => ({
  blockers: rows.filter((row) => !['single', 'clear', 'resume', 'gap'].includes(row.action)).length,
  gaps: rows.filter((row) => row.action === 'gap').length,
});

export function assessment(gold, received) {
  const bad = Object.keys(gold).filter((key) => !isDeepStrictEqual(received[key], gold[key]));
  return { bad, exact: !bad.length && Object.keys(gold).length === Object.keys(received).length };
}

export function triage(stage, team, effort = 'off') {
  assert(['off', 'low', 'medium', 'high', 'max'].includes(effort));
  assert(['original', 'redacted', 'corrected'].includes(stage));
  assert(['solo', 'panel', 'mixed', 'four'].includes(team));
  const agents = [],
    nodes = [{ id: 'start', type: 'input' }],
    edges = [],
    gold = {};
  const connect = (from, to) => edges.push({ from, to });
  const cases = incidents(stage);
  const inputs = fields(ids, (i) => cases[i][0]);
  const facts = fields(ids, (i) => ({ action: cases[i][1], count: cases[i][2] }));
  function actor(id, task, shape, key, senior = false) {
    agents.push({
      id,
      ...(senior && team === 'mixed' ? haiku : { ...flash, reasoning_effort: effort }),
      tools: [],
      memory: { type: 'none' },
      retry: { max: 1, backoff: 'linear' },
      max_tokens: 8192,
      system_prompt:
        'You are ' +
        id +
        ' in a fictional release rehearsal. Use only given records. No actions. Return one JSON object matching the schema and nothing else.',
    });
    nodes.push({
      id,
      type: 'agent',
      agent_ref: id,
      require_answer: true,
      prompt_template: task,
      output_schema: shape,
    });
    gold[id] = key;
  }
  let tail = 'start';
  if (team === 'solo') {
    actor(
      'solo',
      ask +
        'For each case put its result under its ID.\n' +
        ids.map((id) => id + ' {{inputs.' + id + '}}').join('\n'),
      schema(fields(ids, () => item)),
      facts,
    );
    connect(tail, 'solo');
    tail = 'solo';
  } else if (team === 'four') {
    nodes.push(
      { id: 'fork', type: 'parallel', parallel_of: groups },
      { id: 'join', type: 'merge', merge_strategy: 'concat' },
    );
    connect(tail, 'fork');
    for (const [i, name] of groups.entries()) {
      const assigned = ids.slice(3 * i, 3 * i + 3);
      actor(
        name,
        ask +
          'For each case, use its own options and counting unit. Check the action and count independently. If evidence is absent do not infer it. Return the three answers keyed by ID.\n' +
          assigned.map((id) => id + ' {{inputs.' + id + '}}').join('\n'),
        schema(fields(assigned, () => item)),
        fields(assigned, (j) => facts[assigned[j]]),
      );
      connect('fork', name);
      connect(name, 'join');
    }
    const lookups = ids.map((id, i) => 'run.outputs.' + groups[Math.floor(i / 3)] + '.' + id);
    const entries = lookups.map((lookup, i) => ids[i] + ':' + lookup).join(',');
    // Derive both totals from the delivered rows. Avoid asking additional
    // reviewers to retype facts or to count the same labels again.
    nodes.push({
      id: 'summary',
      type: 'transform',
      transform:
        '(()=>{const rows=[' +
        lookups.join(',') +
        '];return {report:{' +
        entries +
        '},blockers:rows.filter(r=>!["single","clear","resume","gap"].includes(r.action)).length,gaps:rows.filter(r=>r.action==="gap").length}})()',
    });
    connect('join', 'summary');
    tail = 'summary';
  } else {
    for (const [i, name] of groups.entries()) {
      const members = ids.slice(3 * i, 3 * i + 3);
      const fork = name + 'fork',
        merge = name + 'join';
      nodes.push(
        { id: fork, type: 'parallel', parallel_of: members },
        { id: merge, type: 'merge', merge_strategy: 'concat' },
      );
      connect(tail, fork);
      for (const id of members) {
        actor(id, ask + '{{inputs.' + id + '}}', item, facts[id]);
        connect(fork, id);
        connect(id, merge);
      }
      actor(
        name,
        'Classify each of the three reports exactly once by action. Ignore count. Action gap adds 1 to gaps. Actions single, clear and resume add nothing. Every other action adds 1 to blockers. Return integer blockers and gaps. ' +
          ref(merge),
        lead,
        summarize(members.map((id) => facts[id])),
        true,
      );
      connect(merge, name);
      tail = name;
    }
    actor(
      'owner',
      'Sum blockers and gaps separately across all four panels. Return integer blockers and gaps. ' +
        groups.map(ref).join(' '),
      lead,
      summarize(Object.values(facts)),
      true,
    );
    connect(tail, 'owner');
    tail = 'owner';
  }
  const preview =
    team === 'four' ? ['summary'] : team === 'solo' ? ['solo'] : [...ids, ...groups, 'owner'];
  const selected =
    team === 'four'
      ? 'run.outputs.summary.report'
      : team === 'solo'
        ? 'run.outputs.solo'
        : '{' + ids.map((id) => id + ':run.outputs.' + id).join(',') + '}';
  nodes.push(
    {
      id: 'review',
      type: 'human_gate',
      gate_type: 'approval',
      message_template:
        'Accept this diagnostic report for the rehearsal only? No write or publication.\n' +
        preview.map((id) => id + ' ' + ref(id)).join('\n'),
    },
    {
      id: 'deliver',
      type: 'transform',
      transform:
        "({decision:run.outputs.review.decision, report:run.outputs.review.decision === 'approved' ? " +
        selected +
        ' : null})',
    },
    { id: 'answer', type: 'output' },
  );
  connect(tail, 'review');
  connect('review', 'deliver');
  connect('deliver', 'answer');
  const workflow = {
    schema_version: '1.0',
    workflow: {
      id: 'triage',
      agents,
      inputs: ids.map((name) => ({ name, type: 'string', required: true })),
      max_parallel: 3,
      nodes,
      edges,
      budget: { max_cost_microcents: 65000000, on_exceed: 'fail', strict_cost_cap: true },
    },
  };
  // Mutable experiment variants must never change later tasks or schemas.
  return { workflow: globalThis.structuredClone(workflow), inputs, gold, facts };
}

// Keep the sealed comparison prompts intact for earlier trials.
export function clarifiedTriage(stage) {
  const result = triage(stage, 'four', 'high');
  result.inputs.n07 = result.inputs.n07.replace(
    'Choose refresh, overwrite or clear.',
    'Choose refresh (require a fresh review), overwrite (write despite changes) or clear (all existing approvals are usable).',
  );
  return result;
}
