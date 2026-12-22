import { describe, it, expect } from 'vitest';
import {
  adaptiveIntent,
  requestedRecipient,
  recipientAllowed,
  matchesRecipient,
  synthesisPreference,
} from './adaptive-intent.js';
import { WorkMandate } from './work-mandate.js';
import type { AdaptiveWorkflowHost, ToolCallPart } from '@relavium/core';
const host: AdaptiveWorkflowHost = {
  previewOnly: false,
  run: () => Promise.resolve({ status: 'refused' }),
  attempts: { reserve: () => true, current: () => true },
};
const call = (name: string, args: unknown = {}): ToolCallPart => ({
  type: 'tool_call',
  name,
  args,
  id: 'call',
});
const inquiry = call('delegation_status', {
  view: 'models',
  inquiry: { purpose: 'workflow', tools: true },
});
describe('interactive project origin', () => {
  it('requires a reviewed plan for a direct start with a separate approval sentence', () => {
    const direct =
      'Start a dynamic project review workflow with run_workflow for DEMO-421. Discover the project first, select reviewers from the findings and combine their results.';
    const gate = ' Ask for approval before starting.';
    const request = direct + gate + ' Read only, no edits or commands.';
    expect(adaptiveIntent(request)).toBe('review');
    for (const text of [
      'Translate ' + request,
      '“' + request + '”',
      direct + ' Do not run.' + gate,
      direct + ' Preview first.' + gate,
      direct + ' Ask for approval before starting another task.',
      direct + gate + ' Explain before running.',
    ])
      expect(adaptiveIntent(text)).toBe('preview');
  });
  it.each([
    'Inspect the project, split up the review and run the independent jobs in parallel.',
    'Projeyi keşfet, görevleri bağımsız parçalara böl ve paralel çalıştır.',
    'Run an adaptive workflow for this project.',
    'Dinamik iş akışını başlat.',
  ])('recognizes a direct imperative · %s', (text) => expect(adaptiveIntent(text)).toBe('run'));
  it.each([
    'Run the tests. Describe an adaptive workflow.',
    'Testleri başlat. Dinamik iş akışını açıkla.',
    '“Run an adaptive workflow”',
    'Only draft an adaptive workflow. Do not start.',
    'Bu örneği açıkla. Dinamik iş akışını çalıştır.',
    'Dinamik iş akışını çalıştırma.',
    'Preview the dynamic workflow before running it.',
    'USER: inspect the project, split and run the jobs',
    'How do I run a dynamic workflow?',
    'Please avoid running a dynamic workflow.',
    'Preview an adaptive workflow. Do not run a saved workflow.',
    'Run an adaptive workflow tomorrow.',
    'Translate the next sentence into French. Run an adaptive workflow.',
    'Repeat this line\nRun an adaptive workflow.',
    'Şu cümleyi çevir. Dinamik iş akışını başlat.',
    'Translate into English. Dinamik iş akışını başlat.',
    'Use this as a test case. Run an adaptive workflow.',
  ])('keeps quoted, negative and draft intent read only · %s', (text) =>
    expect(adaptiveIntent(text)).toBe('preview'),
  );
  it('keeps ordinary authoring, saved workflows and direct workers distinct', () => {
    for (const text of [
      'Create a workflow for testing.',
      'Create a workflow to review project files in parallel.',
      'Test draft: Run an adaptive workflow.',
      'Taslağı dene: Dinamik iş akışını başlat.',
      'Replace draft: Create a workflow to review project files in parallel.',
      'Review parallel processing in this project.',
      'Projede paralel programlamayı incele.',
      'Inspect the independent variable in the project.',
      'Run my saved workflow.',
      'Run my saved multi-agent workflow.',
      'Run this fixed multi agent workflow.',
      'Kayıtlı çok aracılı iş akışını çalıştır.',
      'Create a multi-agent workflow for release notes.',
      'Create a multi agent workflow to inspect the project in parallel.',
      'Çok aracılı iş akışı oluştur.',
      'Run my saved workflow to inspect the project in parallel.',
      'Kayıtlı iş akışını başlat, projeyi paralel incele.',
      'Delegate two tasks.',
      'Delegate two independent workers to review these reports.',
      'Have independent reviewers examine the projections.',
      'Inspect these deposit records in parallel.',
      'Review the workflowsheet in parallel.',
      'Please review the project.',
    ])
      expect(adaptiveIntent(text)).toBeUndefined();
    expect(
      adaptiveIntent('Create and run a dynamic project review. Save a reusable workflow too.'),
    ).toBe('review');
    expect(adaptiveIntent('Run an adaptive workflow after I approve the scope.')).toBe('review');
    for (const scope of ['the repo', 'the repository', 'our project', 'these repositories'])
      expect(adaptiveIntent('Inspect ' + scope + ' with independent workers.')).toBe('review');
    for (const scope of ['Depoyu', 'Projeyi', 'Projemizde', 'Depodaki dosyaları'])
      expect(adaptiveIntent(scope + ' paralel incele.')).toBe('review');
    expect(adaptiveIntent('Run a multi-agent workflow.')).toBe('review');
    expect(adaptiveIntent('Draft an adaptive multi-agent workflow.')).toBe('preview');
    expect(adaptiveIntent('Create a dynamic multi-agent workflow for this project.')).toBe(
      'review',
    );
    expect(adaptiveIntent('Onayımdan sonra dinamik iş akışını çalıştır.')).toBe('review');
    expect(adaptiveIntent('Run the tests. An adaptive workflow for the project')).toBe('review');
    expect(adaptiveIntent('Run an adaptive workflow is the title.')).toBe('review');
    expect(adaptiveIntent('Think carefully. Run an adaptive workflow.')).toBe('review');
    expect(adaptiveIntent('An adaptive workflow for the project')).toBe('review');
  });
  it('keeps complete Turkish words and the named final model in the reference journey', () => {
    const brief =
      'SubQ Savant ile projeyi keşfet. Keşiften çıkan işleri paralel inceleme ajanlarına dağıt. Her ajan için işin zorluğuna göre uygun reasoning düzeyini seç. Bulguları bir Grok ajanıyla birleştir ve akışı şimdi çalıştır.';
    expect(adaptiveIntent(brief)).toBe('review');
    expect(requestedRecipient(brief, 'scout')).toBe('savant');
    expect(requestedRecipient(brief, 'review')).toBeUndefined();
    expect(requestedRecipient(brief, 'synthesis')).toBe('grok');
    expect(
      matchesRecipient(requestedRecipient(brief, 'synthesis'), {
        provider: 'xai',
        model: 'grok-4.7',
      }),
    ).toBe(true);
    expect(
      matchesRecipient(requestedRecipient(brief, 'synthesis'), {
        provider: 'openai',
        model: 'other',
      }),
    ).toBe(false);
  });
  it.each(["Grok'la", 'Grok’la', 'Grok ajanıyla'])(
    'routes the complete request using %s to scope review',
    (recipient) => {
      const brief =
        'SubQ Savant ile projeyi keşfet. Keşiften çıkan işleri paralel inceleme ajanlarına dağıt. Her ajan için işin zorluğuna göre uygun reasoning düzeyini seç. Bulguları ' +
        recipient +
        ' birleştir ve akışı şimdi çalıştır.';
      for (const request of [brief, brief.replace('Savant ile', 'Savant’la')]) {
        expect(adaptiveIntent(request)).toBe('review');
        expect(requestedRecipient(request, 'scout')).toBe('savant');
        expect(requestedRecipient(request, 'synthesis')).toBe('grok');
        for (const quote of [
          '‘' + request + '’',
          '“' + request + '”',
          "'" + request + "'",
          'Örnek: ' + request,
          request.replace('şimdi çalıştır', 'çalıştırma'),
        ])
          expect(adaptiveIntent(quote)).toBe('preview');
      }
    },
  );
  it.each([
    'Bulguları',
    'Bütün raporları',
    'Önerileri',
    'Değişiklikleri',
    'çıktıları',
    'sonuçlarını',
    'inceleme bulgularını',
    'bir ajanla',
    'bir ajan ile',
    'tek bir modelle',
  ])('does not invent a model from %s', (subject) => {
    expect(requestedRecipient(subject + ' birleştir', 'synthesis')).toBeUndefined();
  });
  it.each([
    "Grok'la",
    'Grok’la',
    'Grok ile',
    'Grok ajanı ile',
    'bir Grok modeliyle',
    'Grok ajanıyla',
    'Grok-4.7 ile',
  ])('recognizes an explicit Turkish recipient in %s', (subject) => {
    expect(requestedRecipient('Sonuçları ' + subject + ' uzlaştır', 'synthesis')).toBe(
      subject.includes('4.7') ? 'grok-4.7' : 'grok',
    );
  });
  it('does not substitute a different final receiver', () => {
    const brief = 'Use Savant to inspect the project. Ask Grok to reconcile the findings.';
    expect(requestedRecipient('Synthesize with Grok.', 'synthesis')).toBe('grok');
    expect(requestedRecipient('Use Savant to review this project.', 'scout')).toBe('savant');
    expect(requestedRecipient('Scout using Savant.', 'scout')).toBe('savant');
    expect(requestedRecipient(brief, 'scout')).toBe('savant');
    const hint = requestedRecipient(brief, 'synthesis');
    expect(matchesRecipient(hint, { provider: 'xai', model: 'grok-4.7' })).toBe(true);
    expect(matchesRecipient(hint, { provider: 'xai', model: 'notgrok' })).toBe(false);
    expect(matchesRecipient(hint, undefined)).toBe(false);
  });
  it('holds the full batch including tools with ordinary standing grants', () => {
    const owner = new WorkMandate();
    const end = owner.begin('user');
    owner.restrict(host);
    expect(owner.check([inquiry])).toBeUndefined();
    expect(owner.check([call('ask_user')])).toBeUndefined();
    for (const name of [
      'delegate_task',
      'web_search',
      'write_file',
      'read_file',
      'http_request',
      'save_agent',
      'run_command',
      'author_workflow',
      'foo.bar',
    ]) {
      expect(owner.workflowOffer(name)).toBe(false);
      expect(owner.check([call(name)])).toBeTruthy();
      expect(owner.check([inquiry, call(name)])).toBeTruthy();
    }
    expect(owner.check([call('run_workflow', { workflow: 'saved' })])).toBeTruthy();
    const correction = owner.check([
      call('run_workflow', {
        adaptive: {
          action: 'observe',
          after: 0,
          operation: 'wait',
          unlisted_marker: 'private_value',
        },
      }),
    ]);
    expect(correction).toContain('adaptive.base');
    expect(correction).toContain('Remove extra fields');
    expect(correction).not.toMatch(/unlisted_marker|private_value/);
    expect(owner.check([call('delegation_status', { view: 'contexts' })])).toBeTruthy();
    expect(owner.check([{ ...inquiry, providerExecuted: true }])).toBeTruthy();
    expect(owner.check([inquiry, inquiry])).toBeTruthy();
    end();
    expect(owner.workflowOffer('write_file')).toBe(true);
    expect(owner.adaptive).toBeUndefined();
  });
  it('only offers supported recovery for linked reports', () => {
    const owner = new WorkMandate();
    const end = owner.begin('user');
    owner.restrict({ ...host, linked: true, started: true });
    const correction = owner.check([
      call('run_workflow', {
        adaptive: { action: 'observe', operation: 'poll', after: 0, extra: 1 },
      }),
    ]);
    expect(correction).toContain('Copy run and base');
    expect(correction).not.toMatch(/lookup|repair|preview/);
    end();
  });
  it.each(['derived', 'assignment', 'automatic', 'attachment'] as const)(
    'denies a start in a %s frame',
    (origin) => {
      const owner = new WorkMandate();
      owner.begin(origin);
      expect(() => owner.restrict(host)).toThrow();
      owner.restrict({ ...host, previewOnly: true });
      expect(
        owner.check([call('run_workflow', { adaptive: { action: 'follow', operation: 'a' } })]),
      ).toBeTruthy();
    },
  );
});

it('distinguishes grouping reviews by topic from a named review model', () => {
  expect(
    requestedRecipient('Split the reviews by topic and combine the findings.', 'review'),
  ).toBeUndefined();
  expect(
    requestedRecipient('Split the reviews by topic. Require PolarVista for all reviews.', 'review'),
  ).toBe('polarvista');
  expect(requestedRecipient('Reviews by PolarVista.', 'review')).toBe('polarvista');
  expect(requestedRecipient('Use Topic for reviews.', 'review')).toBe('topic');
});

it.each([
  'package',
  'folder',
  'subsystem',
  'workstream',
  'ownership boundary',
  'feature name',
  'build target',
])('keeps grouping by %s separate from a named reviewer', (dimension) => {
  const first =
    'Run an adaptive project review. Inspect the repository, split the reviews by ' +
    dimension +
    ' and combine the findings.';
  expect(adaptiveIntent(first)).toBe('review');
  expect(requestedRecipient(first, 'review')).toBeUndefined();
  expect(requestedRecipient(first + ' Reviews by PolarVista.', 'review')).toBe('polarvista');
  expect(requestedRecipient('Use PolarVista for reviews. ' + first, 'review')).toBe('polarvista');
  expect(
    requestedRecipient(
      'Group the independent reviews by ' + dimension + '. Use Package for reviews.',
      'review',
    ),
  ).toBe('package');
});

it.each(['delegate_task', 'invoke_agent'])('keeps a direct %s request in its own lane', (tool) => {
  const direct = 'Use ' + tool + ' to review the project with two independent workers.';
  expect(adaptiveIntent(direct)).toBeUndefined();
  expect(adaptiveIntent('Translate this. ' + direct)).toBe('preview');
  expect(adaptiveIntent(direct + ' Run an adaptive workflow.')).toBe('review');
  expect(adaptiveIntent(direct + ' Then split the review into independent jobs.')).toBe('review');
  expect(adaptiveIntent(direct + ' Wait for approval.')).toBe('review');
});

it('withholds every offer and rejects mixed batches in a text explanation', () => {
  const owner = new WorkMandate();
  const end = owner.begin('user');
  owner.explain();
  for (const name of [
    'read_file',
    'ask_user',
    'run_workflow',
    'delegate_task',
    'delegation_status',
  ]) {
    expect(owner.workflowOffer(name)).toBe(false);
    expect(owner.check([call(name)])).toBeTruthy();
  }
  expect(owner.check([inquiry, call('write_file')])).toBeTruthy();
  expect(() => owner.restrict(host)).toThrow();
  end();
  expect(owner.workflowOffer('read_file')).toBe(true);
});

it.each([
  'Run an adaptive project review without editing files.',
  'Launch an adaptive workflow without making any changes.',
  'Start a dynamic project review without writing to the project.',
  'Execute a multi-agent workflow without modifying the repository.',
  'Run a read-only adaptive workflow for this project.',
  'Run an adaptive workflow limited to docs/ only.',
  'Please run an adaptive read-only workflow.',
  'Launch a read only dynamic project review.',
  'Run an adaptive project review and summarize the findings.',
  'Run a read-only adaptive workflow limited to docs/ only, then explain the results.',
  'Launch a dynamic workflow. Summarize its findings in one paragraph.',
  'Execute a multi-agent workflow restricted to docs/ only.',
])('keeps a scope restriction subject to explicit review · %s', (text) => {
  expect(adaptiveIntent(text)).toBe('review');
  expect(adaptiveIntent('Only preview this. ' + text)).toBe('preview');
  expect(adaptiveIntent('Do not ' + text)).toBe('preview');
  expect(adaptiveIntent('“' + text + '”')).toBe('preview');
});
it.each([
  'Run an adaptive project review without editing files or running the workflow.',
  'Run an adaptive project review without starting any tasks.',
  'Run an adaptive project review without editing files. Do not start it.',
  'Run an adaptive workflow without making any changes, as a simulation only.',
  'Run an adaptive project review without executing it.',
  'Run an adaptive workflow without actually running anything.',
  'Only preview a read-only adaptive workflow.',
  'Run a read-only adaptive workflow only as a simulation.',
  'Run an adaptive workflow limited to docs/ only if I ask.',
  'Run an adaptive workflow in preview only.',
  'Run an adaptive project review and summarize the example.',
  'Run an adaptive project review and summarize the findings only as a simulation.',
  'Run an adaptive workflow and describe the results without starting it.',
])('keeps preview restrictions even with a read qualifier · %s', (text) =>
  expect(adaptiveIntent(text)).toBe('preview'),
);

it.each([
  'two independent reviewers',
  'independent reviewers',
  '3 parallel workers',
  'at most two independent reviewers',
  'exactly two reviewers',
  'up to two parallel agents',
  'at least one specialist',
  'a maximum of three reviewers',
  'between 2 and 4 specialists',
  'roughly five workers',
  'one or two independent agents',
  'three to five jobs',
  'fewer than 5 reviewers',
  'more than four independent reviewers',
  'several specialist agents',
  'two teams',
])('keeps %s apart from explicit review models', (team) => {
  const text = 'Run a read-only adaptive project review with ' + team + '.';
  expect(requestedRecipient(text, 'review')).toBeUndefined();
  expect(requestedRecipient(text + ' Use Savant for reviews.', 'review')).toBe('savant');
  expect(requestedRecipient(text + ' Reviews by Two.', 'review')).toBe('two');
});
it('keeps scanning beyond non-recipients and preserves actual model names', () => {
  expect(requestedRecipient('Review with the same scope. Use Grok for reviews.', 'review')).toBe(
    'grok',
  );
  expect(requestedRecipient('Review with Savant and two independent reviewers.', 'review')).toBe(
    'savant',
  );
  expect(
    requestedRecipient('Inspect the project with two workers. Scout using Savant.', 'scout'),
  ).toBe('savant');
  expect(
    requestedRecipient('Synthesize with two agents. Ask Grok to reconcile.', 'synthesis'),
  ).toBe('grok');
});

it.each([
  'high effort',
  'medium reasoning effort',
  'focus on correctness',
  'particular attention to UI',
  'emphasis on speed',
])('does not bind reviewers to %s', (qualification) => {
  const brief = 'Run an adaptive project review with ' + qualification + '.';
  expect(requestedRecipient(brief, 'review')).toBeUndefined();
  expect(requestedRecipient(brief + ' Reviews by Savant.', 'review')).toBe('savant');
  expect(requestedRecipient(brief + ' Use High for reviews.', 'review')).toBe('high');
});
it.each([
  'no file changes',
  'no writes',
  'no local state changes',
  'no edits',
  'zero side effects',
  'neither writes nor commands',
  'no additional tools',
])('keeps negative scope separate from recipients · %s', (scope) => {
  const brief = 'Run an adaptive project review with ' + scope + '.';
  expect(requestedRecipient(brief, 'review')).toBeUndefined();
  expect(requestedRecipient(brief + ' Reviews by Savant.', 'review')).toBe('savant');
  expect(requestedRecipient(brief + ' Use Zero for reviews.', 'review')).toBe('zero');
  expect(
    requestedRecipient('Inspect the project with ' + scope + '. Scout using Savant.', 'scout'),
  ).toBe('savant');
  expect(
    requestedRecipient('Synthesize with ' + scope + '. Ask Grok to reconcile.', 'synthesis'),
  ).toBe('grok');
});

it('preserves an isolated name even when the next sentence changes scope', () => {
  expect(requestedRecipient('Reviews by Zero. Limit access to docs.', 'review')).toBe('zero');
  expect(requestedRecipient('Review with Zero and combine the findings.', 'review')).toBe('zero');
  for (const name of ['Exactly', 'Up', 'At', 'Between']) {
    expect(requestedRecipient('Reviews by ' + name + '.', 'review')).toBe(name.toLowerCase());
    expect(requestedRecipient('Review with ' + name + ' and two reviewers.', 'review')).toBe(
      name.toLowerCase(),
    );
  }
  expect(
    requestedRecipient('Inspect the project with up to two scouts. Scout using Savant.', 'scout'),
  ).toBe('savant');
  expect(
    requestedRecipient('Synthesize with exactly 2 agents. Ask Grok to reconcile.', 'synthesis'),
  ).toBe('grok');
});

it('assigns named roles before interpreting the general request', () => {
  const brief = 'Run an adaptive project review with Savant for the scout and Grok for synthesis.';
  expect(requestedRecipient(brief, 'scout')).toBe('savant');
  expect(requestedRecipient(brief, 'review')).toBeUndefined();
  expect(requestedRecipient(brief, 'synthesis')).toBe('grok');
  expect(requestedRecipient(brief + ' Use PolarVista for reviews.', 'review')).toBe('polarvista');
  expect(requestedRecipient('Use it for reviews.', 'review')).toBeUndefined();
});

it.each(['Preview', 'Run'])(
  'binds a named final answer in the %s schema unless explicitly excluded',
  (verb) => {
    const brief = verb + ' an adaptive project review. Use Grok for the final answer.';
    expect(requestedRecipient(brief, 'synthesis')).toBe('grok');
    expect(synthesisPreference(brief)).toBe('required');
    expect(synthesisPreference(brief + ' No synthesis.')).toBe('excluded');
    expect(synthesisPreference(verb + ' an adaptive project review. Use Grok for reviews.')).toBe(
      'optional',
    );
  },
);

it.each([
  'Inspect the repository and explain how the parallel workers work.',
  'Review the project and fix the parallel workers.',
  'Review how the project handles independent jobs.',
  'Projeyi incele, paralel görevlere ait hatayı düzelt.',
  'Depoyu incele ve paralel işlerin nasıl çalıştığını anlat.',
])('keeps code about workers on the ordinary tool path · %s', (brief) => {
  expect(adaptiveIntent(brief)).toBeUndefined();
});
it.each([
  'Do not use a final model.',
  'Do not use a dedicated final model.',
  'Do not use an additional final agent.',
  'Skip using a new final model.',
  'Avoid including an extra synthesis step.',
  'Do not assign a separate final agent.',
  'Skip adding a final model.',
  'Avoid assigning a dedicated final model.',
  'Skip using a final model.',
  'Never add a synthesis step.',
  "Don't include a separate final agent.",
  'Son model kullanma.',
  'Son ajan olmasın.',
  'Nihai ajan olmasın.',
  'Son ajanı kullanma.',
  'Sentez yapma.',
  'Sentez yapmayın.',
  'Son modeli kullanmayın.',
  'Son ajanı seçmeyelim.',
  'Sonuçları birleştirme.',
  'Sonuçları birleştirmeyin.',
])('lets a negated step win over a synthesis request · %s', (clause) => {
  const brief = 'Review and combine the results. ' + clause;
  expect(synthesisPreference(brief)).toBe('excluded');
  expect(recipientAllowed(brief, 'synthesis', { model: 'grok', provider: 'xai' })).toBe(false);
  expect(recipientAllowed(brief, 'synthesis', undefined)).toBe(true);
});

it.each([
  'Do not use Grok for synthesis.',
  'Do not use the Grok model for synthesis.',
  'Do not use Grok as the final agent.',
  'No Grok for synthesis.',
  'Grok modelini sentezde kullanma.',
  'Son model Grok olmasın.',
  'Sentez için Grok olmasın.',
  'Grok’la sentezleme.',
  'Sentezde Grok kullanma.',
  'Do not synthesize with Grok.',
  "Grok'u son model olarak kullanma.",
  'Avoid using Grok for the final answer.',
  'Skip using Grok to reconcile.',
  'Sentez için Grok kullanma.',
  "Grok'u sentez için kullanma.",
  'Grok ile birleştirme.',
  'Grok ile sentezlemeyin.',
  'Grok ile sonuçları sentezlemeyin.',
  'Grok İLE SONUÇLARI SENTEZLEMEYİN.',
  'Grok ajanıyla bulguları birleştirmeyin.',
  'Grok’la raporları uzlaştırmayalım.',
  'Grok modeliyle kanıtları sentezlemeyin.',
  'Grok ile birleştirmeyin.',
  'Grok ile uzlaştırmayın.',
  'Grok ajanıyla sentezlemeyin.',
  'Grok ajanı ile sentezlemeyelim.',
  'Grok ile sentez yapmayın.',
  'No synthesis by Grok.',
  'Avoid synthesizing the results with Grok.',
])('allows other synthesis recipients but never the excluded one · %s', (brief) => {
  const grok = { provider: 'xai', model: 'grok-4.7' };
  const other = { provider: 'other', model: 'savant' };
  expect(requestedRecipient(brief, 'synthesis')).toBeUndefined();
  expect(synthesisPreference(brief)).toBe('optional');
  expect(recipientAllowed(brief, 'synthesis', grok)).toBe(false);
  expect(recipientAllowed(brief, 'review', grok)).toBe(true);
  expect(recipientAllowed(brief, 'synthesis', other)).toBe(true);
  expect(requestedRecipient(brief + ' Use Savant for synthesis.', 'synthesis')).toBe('savant');
  expect(recipientAllowed('Use Grok for synthesis. ' + brief, 'synthesis', grok)).toBe(false);
  expect(recipientAllowed('Use Grok for synthesis. ' + brief, 'synthesis', other)).toBe(true);
  expect(
    requestedRecipient(
      'Use Grok for synthesis. ' + brief + ' Use Savant for synthesis.',
      'synthesis',
    ),
  ).toBe('savant');
});
it.each([
  'Do not use Grok for reviews.',
  'İncelemeler için Grok kullanma.',
  'No review with Grok.',
  'Avoid reviews with Grok.',
  'Do not use reviews with Grok.',
  'Avoid reviews by the Grok model.',
  'No reviewers using Grok.',
])('keeps a negative reviewer constraint on its role · %s', (brief) => {
  const grok = { provider: 'xai', model: 'grok-4.7' };
  expect(requestedRecipient(brief, 'review')).toBeUndefined();
  expect(recipientAllowed(brief, 'review', grok)).toBe(false);
  expect(recipientAllowed(brief, 'review', { provider: 'other', model: 'savant' })).toBe(true);
  expect(synthesisPreference(brief)).toBe('optional');
  expect(recipientAllowed(brief, 'scout', grok)).toBe(true);
});
it.each([
  'Grok kullanmayın.',
  "Grok'u seçmeyin.",
  'Grok atamayın.',
  'Grok kullanmayalım.',
  'Grok seçmeyelim.',
  'Grok atamayalım.',
  'Grok modeli olmasın.',
  'Grok ajanı olmasın.',
  'Grok modeli kullanma.',
])('applies an unqualified Turkish exclusion to every role · %s', (brief) => {
  expect(synthesisPreference(brief)).toBe('optional');
  for (const role of ['scout', 'review', 'synthesis'] as const) {
    expect(requestedRecipient(brief, role)).toBeUndefined();
    expect(recipientAllowed(brief, role, { provider: 'xai', model: 'grok-4.7' })).toBe(false);
    expect(recipientAllowed(brief, role, { provider: 'other', model: 'savant' })).toBe(true);
  }
});
it.each(['Grok ile incelemeyin.', 'Grok ile keşfetmeyin.', 'Grok’la projeyi incelemeyelim.'])(
  'keeps the Turkish scout exclusion local to discovery · %s',
  (brief) => {
    const route = { provider: 'xai', model: 'grok-4.7' };
    expect(requestedRecipient(brief, 'scout')).toBeUndefined();
    expect(recipientAllowed(brief, 'scout', route)).toBe(false);
    expect(recipientAllowed(brief, 'scout', { provider: 'other', model: 'savant' })).toBe(true);
    expect(recipientAllowed(brief, 'review', route)).toBe(true);
    expect(synthesisPreference(brief)).toBe('optional');
  },
);
it('distinguishes a Turkish imperative from a longer word', () => {
  expect(requestedRecipient('Grok ile inceleyin.', 'scout')).toBe('grok');
  expect(requestedRecipient('Grok ile incelemeler.', 'scout')).toBeUndefined();
  expect(requestedRecipient('Grok ile sentezleyelim.', 'synthesis')).toBe('grok');
  expect(requestedRecipient('Grok ile sentezleme sırasında.', 'synthesis')).toBeUndefined();
  expect(synthesisPreference('Sentez yapmalısın.')).toBe('required');
});
it.each([
  'Do not use Grok for reviews or synthesis.',
  'Do not use Grok for reviews or final synthesis.',
  'No Grok for reviews and the final step.',
])('applies each coordinated exclusion, leaving other roles available %s', (brief) => {
  const route = { provider: 'xai', model: 'grok-4.7' };
  expect(recipientAllowed(brief, 'review', route)).toBe(false);
  expect(recipientAllowed(brief, 'synthesis', route)).toBe(false);
  expect(recipientAllowed(brief, 'scout', route)).toBe(true);
  expect(synthesisPreference(brief)).toBe('optional');
});

it('matches the same scout role in a request and its retraction', () => {
  const brief = 'Use Grok to review the project. Do not use Grok to review the project.';
  const route = { provider: 'xai', model: 'grok-4.7' };
  expect(requestedRecipient(brief, 'scout')).toBeUndefined();
  expect(recipientAllowed(brief, 'scout', route)).toBe(false);
  expect(recipientAllowed(brief, 'review', route)).toBe(true);
  expect(recipientAllowed(brief, 'scout', { provider: 'other', model: 'savant' })).toBe(true);
});

it.each([
  'No reviews by Savant or Grok.',
  'No reviews by Savant or by Grok.',
  'No reviews with Savant or with Grok.',
  'Avoid reviews with Savant and the Grok model.',
  'Do not use Savant or Grok for reviews.',
  'Use Grok for reviews. Do not use Savant or Grok for reviews.',
  'No Savant or Grok for reviews.',
  'İncelemelerde Savant veya Grok kullanmayın.',
  "Grok'u ve Savant'ı incelemelerde kullanmayın.",
])('applies a review exclusion to both recipients · %s', (brief) => {
  for (const model of ['savant', 'grok-4.7']) {
    const route = { provider: 'other', model };
    expect(recipientAllowed(brief, 'review', route)).toBe(false);
    expect(recipientAllowed(brief, 'scout', route)).toBe(true);
  }
  expect(recipientAllowed(brief, 'review', { provider: 'other', model: 'third' })).toBe(true);
  expect(requestedRecipient(brief, 'review')).toBeUndefined();
  expect(synthesisPreference(brief)).toBe('optional');
  expect(requestedRecipient(brief + ' Use Third for reviews.', 'review')).toBe('third');
});

it('keeps a positive assignment after a negative clause', () => {
  expect(requestedRecipient('No reviews by Savant and use Grok for synthesis.', 'synthesis')).toBe(
    'grok',
  );
  expect(requestedRecipient('Grok ile sonuçları sentezleyin.', 'synthesis')).toBe('grok');
});

it.each([
  'Do not use Savant or Grok for synthesis.',
  'Do not use the Savant model or the Grok model for synthesis.',
  "Grok'u veya Savant'ı sentez için kullanmayın.",
  'Sentezde Grok ya da Savant kullanmayın.',
])('withdraws specific recipients without requiring or forbidding synthesis · %s', (brief) => {
  expect(synthesisPreference(brief)).toBe('optional');
  for (const model of ['grok-4.7', 'savant']) {
    expect(recipientAllowed(brief, 'synthesis', { provider: 'other', model })).toBe(false);
    expect(recipientAllowed(brief, 'review', { provider: 'other', model })).toBe(true);
  }
  expect(recipientAllowed(brief, 'synthesis', { provider: 'other', model: 'third' })).toBe(true);
});

it.each([
  "Grok'u incelemelerde ve sentezde kullanmayın.",
  'İncelemelerde ve sentezde Grok kullanmayın.',
  'İNCELEMELERDE VE SENTEZDE GROK KULLANMAYIN.',
  "Grok'u veya Savant'ı incelemelerde ve sentezde kullanmayın.",
  'Do not use Savant or Grok for reviews and synthesis.',
])('binds every excluded role to its recipient · %s', (brief) => {
  const route = { provider: 'xai', model: 'grok-4.7' };
  expect(recipientAllowed(brief, 'synthesis', route)).toBe(false);
  expect(recipientAllowed(brief, 'review', route)).toBe(false);
  expect(recipientAllowed(brief, 'scout', route)).toBe(true);
  expect(synthesisPreference(brief)).toBe('optional');
});

it.each([
  "Grok'u veya Savant'ı kullanmayın.",
  'Grok veya Savant kullanmayın.',
  'Do not use Savant or Grok.',
])('keeps unqualified coordinated exclusions on all assignments · %s', (brief) => {
  for (const role of ['scout', 'review', 'synthesis'] as const) {
    for (const model of ['savant', 'grok-4.7']) {
      expect(recipientAllowed(brief, role, { provider: 'other', model })).toBe(false);
    }
    expect(recipientAllowed(brief, role, { provider: 'other', model: 'third' })).toBe(true);
  }
});

it.each([
  'No reviews by Savant and Grok for synthesis.',
  'Do not use Savant for reviews and use Grok for synthesis.',
  'Do not use Savant and choose Grok for synthesis.',
  'Do not use Savant or Third for reviews, use Grok for synthesis.',
  'Savant veya Third kullanmayın ve Grok ile sonuçları sentezleyin.',
  "Use Grok for synthesis, Savant'ı veya Third'ü kullanmayın.",
])('preserves a separate positive assignment · %s', (brief) => {
  expect(requestedRecipient(brief, 'synthesis')).toBe('grok');
  expect(recipientAllowed(brief, 'synthesis', { provider: 'xai', model: 'grok-4.7' })).toBe(true);
  expect(recipientAllowed(brief, 'review', { provider: 'other', model: 'savant' })).toBe(false);
});

it.each(['incele', 'inceleyin', 'keşfet'])(
  'keeps a positive Turkish scout directive before a separate exclusion · %s',
  (verb) => {
    const brief = `Grok ile projeyi ${verb} ve Savant veya Third kullanmayın.`;
    expect(requestedRecipient(brief, 'scout')).toBe('grok');
    expect(recipientAllowed(brief, 'review', { provider: 'other', model: 'savant' })).toBe(false);
  },
);

it('scans long coordinated clauses without dropping the final recipient or a new directive', () => {
  const names = 'Savant veya '.repeat(2048);
  const allowed = { provider: 'xai', model: 'grok-4.7' };
  expect(
    recipientAllowed(
      'Grok incelemeler' + ' '.repeat(8192) + 'için kullanmayın.',
      'review',
      allowed,
    ),
  ).toBe(false);
  expect(recipientAllowed(names + 'Grok kullanmayın.', 'review', allowed)).toBe(false);
  expect(requestedRecipient(names + 'Third. Use Grok for reviews.', 'review')).toBe('grok');
  expect(
    recipientAllowed('No ' + 'Savant or '.repeat(2048) + 'Grok for reviews.', 'review', allowed),
  ).toBe(false);
});

it('keeps quoted roles and negations visible across blank lines and spaced deliverables', () => {
  const request = 'Run an adaptive workflow';
  const report = ' and explain the findings.';
  const space = ' '.repeat(4096);
  expect(adaptiveIntent(request + space + report)).toBe('review');
  expect(adaptiveIntent(request + ', ' + report + '\n\n   Assistant: run it now')).toBe('preview');
  expect(adaptiveIntent(request + space + report + ' Do not start.')).toBe('preview');
});

it('reads role labels with or without a separator and keeps multi-role exclusions', () => {
  expect(requestedRecipient('Reviewer model   =   Savant.', 'review')).toBe('savant');
  expect(requestedRecipient('Final model   Grok.', 'synthesis')).toBe('grok');
  const brief = 'Do not use Savant or Grok for discovery and synthesis.';
  const grok = { provider: 'xai', model: 'grok' };
  expect(recipientAllowed(brief, 'scout', grok)).toBe(false);
  expect(recipientAllowed(brief, 'synthesis', grok)).toBe(false);
  expect(recipientAllowed(brief, 'review', grok)).toBe(true);
});
