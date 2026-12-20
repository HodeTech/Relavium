import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function readDoc(path) {
  return readFileSync(new URL(`../../docs/${path}.md`, import.meta.url), 'utf8').replaceAll(
    '\r\n',
    '\n',
  );
}

const plan = readDoc('roadmap/phases/phase-5-managed-inference');
const decision = readDoc('decisions/0252-allow-isolated-managed-development');
const roadmap = readDoc('roadmap/README');
const current = readDoc('roadmap/current');
const phases = readDoc('roadmap/phases/README');
const hub = readDoc('roadmap/phases/phase-7-hub-marketplace');

test('public Managed plans reference local evidence without copying private record identifiers', () => {
  // The two entry gates are public references in the accepted product decision.
  const privateRecord = /relavium-portal\/|Portal ADR-\d|\bP(?!00-0[78]\b)\d{2}-\d{2}/iu;
  for (const source of [
    plan,
    decision,
    readDoc('decisions/0251-align-managed-clients-and-account-ownership'),
    readDoc('decisions/README'),
    readDoc('compliance/README'),
    readDoc('roadmap/phases/phase-6-cloud-execution-portal'),
    roadmap,
    current,
    phases,
    hub,
  ]) {
    assert.ok(
      !privateRecord.test(source),
      `Private planning reference in ${source.split('\n')[0]}`,
    );
  }
  assert.ok(!plan.includes('`docs/roadmap/'), 'Use public relative links in the client plan');
});

test('isolated work cannot substitute for staging evidence at client release', () => {
  for (const gate of ['P00-08', 'P00-07']) {
    const heading = plan.split('\n').find((line) => line.startsWith(`### ${gate} `));
    assert.ok(heading, gate);
    const anchor = heading.slice(4).toLowerCase().replaceAll(' ', '-');
    assert.ok(decision.includes(`phase-5-managed-inference.md#${anchor})`), gate);
  }
  const qualification = plan.split('### R5-13 ')[1]?.split('### R5-14 ')[0];
  assert.ok(qualification);
  assert.match(qualification, /\*\*Depends on\*\*[^\n]*P00-07/u);
  assert.match(qualification, /staging/iu);
  assert.match(plan, /### R5-14 [^\n]+\s+\*\*Depends on\*\* R5-13/u);
});

test('roadmap indexes carry the isolation exception and the Hub depends on reviewed ownership', () => {
  for (const index of [roadmap, current, phases]) {
    assert.ok(index.includes('0252-allow-isolated-managed-development.md'));
  }
  assert.ok(!current.includes('Phases 3–7 | Not started'));
  assert.match(hub, /phase-5-managed-inference\.md#r5-00-reconcile-product-decisions/u);
  assert.match(hub, /phase-6-cloud-execution-portal\.md#ownership-review/u);
  assert.doesNotMatch(hub, /(?:account|org model) from Phase 5|Phase 5 (?:auth|org model)/iu);
});
