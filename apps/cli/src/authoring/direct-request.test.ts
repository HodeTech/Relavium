import { describe, expect, it } from 'vitest';
import {
  directAuthoringRequest,
  explicitProjectArtifact,
  directDraftSample,
  explicitlyReplacesDraft,
  reviewCurrentDraftRequest,
} from './direct-request.js';

describe('direct authoring request', () => {
  it.each([
    ['PR açıklamalarını inceleyen bir workflow oluştur. İki agent paralel çalışsın.', 'workflow'],
    ['  Ürün hikayelerini inceleyen bir agent oluşturabilir misin?\nYalnızca metin.  ', 'agent'],
    ['Create a workflow with one agent. Use my selected model.', 'workflow'],
    ['Create a workflow that explains how to summarize meeting notes.', 'workflow'],
    ['Create a workflow that asks me for approval before running.', 'workflow'],
    ['Create a workflow that can run immediately.', 'workflow'],
    ['Create a workflow that can build a program and run it.', 'workflow'],
    ['Create a workflow for my test suite that when called must\nrun it.', 'workflow'],
    [
      'Create a workflow for a test suite in which the first agent called must\nrun it.',
      'workflow',
    ],
    [
      'Create a workflow in which the first agent called will build a test suite and run it immediately.',
      'workflow',
    ],
    [
      'Create a workflow that when called will build a test suite and run it immediately.',
      'workflow',
    ],
    [
      'Create a workflow with a reviewer named Will who will build a program and run it now.',
      'workflow',
    ],
    ['Create a workflow that can build a program\nand run it.', 'workflow'],
    ['Create a workflow with two agents who compile a program and run it.', 'workflow'],
    ['Create a workflow with a stage where two agents compile a program\nand run it.', 'workflow'],
    ['Create a workflow with this system prompt: Build a program and run it.', 'workflow'],
    ["Create a workflow. Include this example ('Build it. Run it now.').", 'workflow'],
    ['Create a workflow. Example:‘Compile the program. Run it now.’', 'workflow'],
    [
      'Create a workflow. Include these exact instructions: Prepare the program.\nRun it now.\nReport the status.',
      'workflow',
    ],
    [
      'Create a workflow. Use the following prompt verbatim:\nCompile the program.\nRun it now.',
      'workflow',
    ],
    [
      'Bir workflow oluştur. Şu örnek metni kullan: Önce programı derle. Şimdi çalıştır.',
      'workflow',
    ],
    [
      'Create a workflow for the following release steps.\n1. Compile the project.\n2. Run it.',
      'workflow',
    ],
    ['Create a workflow for these steps: 1. Prepare it. 2. Run it now.', 'workflow'],
    ['Create a workflow. Include this example verbatim.\n\n    Run it now.', 'workflow'],
    ['Bir workflow oluştur. Örnek metni kullan.\n\tŞimdi çalıştır.', 'workflow'],
    ['Create a workflow. It must explain how to run it now.', 'workflow'],
    ['Create a workflow. Run it tomorrow.', 'workflow'],
    ['Create a workflow. Run it\ntomorrow.', 'workflow'],
    ['Create a workflow to review files\nRun it\ntomorrow.', 'workflow'],
    ['Create a workflow to\nRun it now.', 'workflow'],
    ['Create a workflow that prints\nRun it now.', 'workflow'],
    ['Create a workflow that echoes\nRun it now.', 'workflow'],
    ['Create a workflow that can\nRun it now.', 'workflow'],
    ['Create a workflow with agents who must not run it now.', 'workflow'],
    ['Create a workflow with agents who must not\nrun it now.', 'workflow'],
    ["Create a workflow with agents who shouldn't\nrun it now.", 'workflow'],
    ['Create a workflow that lets users\nrun it now.', 'workflow'],
    ['Create a workflow that teaches users\nRun it now.', 'workflow'],
    ['Create a workflow to compile a package\nand run it.', 'workflow'],
    ['Create a workflow that tells the user\nRun the workflow now.', 'workflow'],
    ['Create a workflow with agents who compile a program\nRun it now.', 'workflow'],
    ['Create a workflow that tells users to download the app\nRun it now.', 'workflow'],
    ['Create a workflow. It must explain how to\nrun it now.', 'workflow'],
    ['Create a workflow. Include this example: “Run it now.”', 'workflow'],
    ['Create a workflow. Use ?api_key=SECRET12345abc. Run it now.', 'workflow'],
    ['Create a workflow. Example:\nRun it now.', 'workflow'],
    [
      'Create a workflow. Use the following example\nfor the assistant: Compile. Run it now.',
      'workflow',
    ],
    [
      'Bir workflow oluştur. Bu örneği kullan. Talimatlar\nagenta: Derle. Şimdi çalıştır.',
      'workflow',
    ],
    ['Create a workflow that tells users to download the app and run it now.', 'workflow'],
    ['Create a workflow to build an app and run it immediately.', 'workflow'],
    ['Create a workflow. Example.\nRun it now.', 'workflow'],
    ['Create a workflow. Steps:\nCompile.\nRun it now.', 'workflow'],
    ['Create a workflow with this description: Build a program. Run it now.', 'workflow'],
    ['Create a workflow. Commands\nCompile. Run it now.', 'workflow'],
    ['Create a workflow with these instructions\nBuild a program\nRun it now.', 'workflow'],
    ['Create a workflow with this system prompt\nRun it now.', 'workflow'],
    ['Create a workflow using the following example\nRun it now.', 'workflow'],
    ['Bir workflow oluştur. Şu talimatlar\nŞimdi çalıştır.', 'workflow'],
    ['Create a workflow. Instructions. Compile. Run it now.', 'workflow'],
    ['Create a workflow that can build a program and run it now.', 'workflow'],
    ['Bir workflow oluştur. Adımlar:\nDerle.\nŞimdi çalıştır.', 'workflow'],
    ['Bir workflow oluştur. Yönerge. Derle. Şimdi çalıştır.', 'workflow'],
    ['Bir workflow oluştur. Alıntılar:\nDerle. Şimdi çalıştır.', 'workflow'],
    ['Create a workflow.\n~~~text\nRun it now.\n~~~', 'workflow'],
    ['Create a project workflow. Run it now.', 'workflow'],
    ['Replace draft: Create a workflow. Run it now.', 'workflow'],
    ['Bir workflow oluştur. Şimdi çalıştırma.', 'workflow'],
    ['Bir workflow oluştur. Çalıştırma adımlarını açıkla.', 'workflow'],
    ['Bir workflow oluştur. Workflow’u şimdi çalıştır dedi.', 'workflow'],
    ['Bir workflow oluştur. Workflow’u şimdi çalıştır\ndedi.', 'workflow'],
    ['Projeye bir workflow oluştur. Hemen çalıştır.', 'workflow'],
    ['Taslağı değiştir: Bir workflow oluştur. Hemen çalıştır.', 'workflow'],
    ['Bir workflow oluşturur musun?', 'workflow'],
    ['Bir agent hazırlar mısın?', 'agent'],
    ['Bir workflow oluştur. Hazırlama adımlarını açıkla.', 'workflow'],
    ['Bir workflow oluştur. Hazırlama ve test adımlarını açıkla.', 'workflow'],
    ['Create an assistant-guided workflow.', 'workflow'],
    ['Create a PR description review workflow.', 'workflow'],
    ['Could you create a workflow for text summaries?', 'workflow'],
    ['replace draft: Create a workflow.', 'workflow'],
    ['Taslağı değiştir: Bir agent oluştur.', 'agent'],
    ['Generate an agent to summarize a product description.', 'agent'],
    ['Bir iş akışı hazırla.', 'workflow'],
    ['Projeye bir agent oluştur.', 'agent'],
    ['Create a project agent for summaries.', 'agent'],
    ['Projeye bir agent oluştur. 3 araç çağrısı yapsın.', 'agent'],
  ] as const)('recognizes a creation request without rewriting it: %s', (description, kind) => {
    expect(directAuthoringRequest(description)).toEqual({ kind, description });
  });
  it.each([
    'Create a temporary research agent for this task.',
    "SubQ Savant kullanarak iki agent içeren bir workflow oluştur. Agentlar proje dosyalarını inceleyip sonuçlarını birleştirsin. Workflow'u şimdi çalıştır.",
    'Bir workflow oluştur. Workflow’u şimdi çalıştır!',
    'Bir iş akışı hazırla. Lütfen iş akışını hemen çalıştır.',
    'Bir iş akışı hazırla. İş akışını hemen çalıştır.',
    'Bir workflow oluştur. ŞİMDİ ÇALIŞTIR.',
    'Bir workflow oluştur. Agent sayısı 2. Workflow’u şimdi çalıştır.',
    'Create a workflow with two agents using SubQ Savant 1.4 and run it now.',
    'Bir workflow oluştur\nŞimdi çalıştır.',
    'Bir workflow oluştur. Şimdi çalıştırır mısın?',
    'Bir workflow oluştur. Bunu çalıştır.',
    'Create a workflow. Run it now.',
    'Create a workflow. Run it now please.',
    'Create a workflow. Could you please run the workflow now?',
    'Create a workflow to review files and run it now.',
    'Create a workflow that tells users to download the app and run the workflow now.',
    'Create a workflow that reviews my files and run it now.',
    'Create a workflow for reviews, then run it now.',
    'Create a workflow with a reviewer\nRun it now.',
    'Create a workflow with a reviewer named Will and run it now.',
    'Create a workflow with an agent named Can and run it now.',
    'Create a workflow with a reviewer called Will\nRun it now.',
    'Create a workflow to review files\nRun it now.',
    'Create a workflow to review files\nRun it.',
    'Create a workflow that reviews my files\nRun it now.',
    'Create a workflow with two agents who review files\nRun it now.',
    'Create a workflow that can review files\nRun it now.',
    'Create a workflow to review files\nCould you please run the workflow now?',
    'Create a workflow with two steps. Run it now.',
    'Create a workflow. Please execute the workflow immediately!',
    'Create a workflow with two agents and run it now.',
    '\nCreate a workflow with two agents and run it now.',
    'Create a workflow with two agents. Review these files: foo.ts and bar.ts. Run it now.',
    'Create a workflow. Review `README.md`. Run it now.',
    'Create a workflow\nRun it now.',
    'Create a workflow.\nThen run it.',
    'Create a temporary assistant for this task.',
    'Create an agent. Make three tool calls now.',
    'Bir agent oluştur. Hemen 3 araç çağrısı yapsın.',
    'Workflow nasıl oluşturulur?',
    'Explain how to create a workflow.',
    'Do not create an agent.',
    'Bu araç bir workflow oluşturur.',
    'Bu araç bir workflow oluşturabilir.',
    "Create a workflow. Don't create anything yet; just explain the options.",
    'Don’t create a workflow.',
    "Create a workflow. Don't create the new workflow yet.",
    'Create a workflow. Do not run it yet.',
    "Create a workflow. Don't create files until I confirm.",
    'Create a workflow. Do not start until I say go.',
    'Create a workflow and do not start it until I say go.',
    'Bir workflow oluştur. Önce onayımı bekle.',
    'Bir workflow oluştur. Başlama, onayımı bekle.',
    'Bir workflow oluştur. Durdur, henüz başlamayın.',
    'Create a summary of this workflow.',
    'Create a tutorial to build a workflow.',
    'Create a workflow diagram.',
    'Draft an agent comparison report.',
    'Create documentation explaining a workflow.',
    'Bir örnek cümle olarak “bir workflow oluştur.',
    'Bir örnek cümle olarak bir workflow oluştur.',
    'Create a workflow-related guide.',
    'Draft a report about the agent.',
    'My colleague asked me to create a workflow.',
    'PR açıklaması: Bir workflow oluştur.',
    'Birisi bana bir workflow oluştur dedi.',
    "Create an agent's instructions as an explanation.",
    'Bir agent oluşturma, yalnızca açıklama yap.',
    'Bir workflow oluştur. Oluşturma ve sadece seçenekleri açıkla.',
    'Bir workflow oluştur. Oluşturma ve bekle.',
    'Bir workflow oluştur. Oluşturma çünkü henüz hazır değilim.',
    'Run my existing workflow.',
    'benim için bir agent oluşturur musun? 3 tool call yapsın. birşey deneyeceğim',
    'Bir agent oluşturur musun? 3 araç çağrısı yapsın.',
    'Benim için geçici bir agent oluştur.',
    'Bir alt agent oluştur.',
    'Create a temporary agent for this task.',
    'Here is a report. Create a workflow.',
    '> Create a workflow.',
    '/author',
    'Create a workflow. ' + 'a'.repeat(4096),
  ])('leaves an ambiguous or unsupported request to chat: %s', (description) => {
    expect(directAuthoringRequest(description)).toBeUndefined();
  });
});

it('chooses a project destination only from an explicit user request', () => {
  expect(
    explicitProjectArtifact({
      kind: 'workflow',
      description: 'Create a project workflow for a text summary.',
    }),
  ).toBe(true);
  expect(
    explicitProjectArtifact({ kind: 'workflow', description: 'Projeye bir workflow oluştur.' }),
  ).toBe(true);
  expect(
    explicitProjectArtifact({
      kind: 'workflow',
      description: 'Create a workflow that summarizes project requirements.',
    }),
  ).toBe(false);
  expect(
    explicitProjectArtifact({ kind: 'agent', description: 'Create a project workflow.' }),
  ).toBe(false);
  expect(
    explicitProjectArtifact({ kind: 'agent', description: 'Projeye bir agent oluştur.' }),
  ).toBe(true);
  expect(
    explicitProjectArtifact({
      kind: 'agent',
      description: 'Create a project agent for supplied text.',
    }),
  ).toBe(true);
  expect(
    explicitProjectArtifact({
      kind: 'agent',
      description: 'Create an agent that explains a project.',
    }),
  ).toBe(false);
});

it('recognizes explicit replacement and review actions without matching a normal PR review', () => {
  expect(explicitlyReplacesDraft('replace draft: Create a workflow.')).toBe(true);
  expect(explicitlyReplacesDraft('Taslağı değiştir: Bir agent oluştur.')).toBe(true);
  expect(explicitlyReplacesDraft('Create a workflow to replace draft text.')).toBe(false);
  expect(reviewCurrentDraftRequest('taslağı incele')).toBe(true);
  expect(reviewCurrentDraftRequest('review draft')).toBe(true);
  expect(reviewCurrentDraftRequest('review a PR draft')).toBe(false);
  expect(directAuthoringRequest('Bu PR’ı kapsamlı bir şekilde review et.')).toBeUndefined();
});

it('recognizes only literal sample commands and preserves multiline text data', () => {
  expect(directDraftSample('taslağı dene: Birinci satır\nİkinci satır')).toBe(
    'Birinci satır\nİkinci satır',
  );
  expect(directDraftSample('test draft:\nLine 1\nLine 2  ')).toBe('\nLine 1\nLine 2  ');
  expect(directDraftSample('test draft:')).toBe('');
  expect(directDraftSample('test draft:  indented')).toBe(' indented');
  expect(directDraftSample('test draft:\t\tindented')).toBe('\tindented');
  expect(directDraftSample('Please explain test draft: text')).toBeUndefined();
  expect(directDraftSample('> test draft: text')).toBeUndefined();
});

it('binds the project destination to the first creation clause', () => {
  const nested = 'Create a workflow that explains how to create a project workflow.';
  const project = 'Create a project workflow from supplied notes.';
  expect(explicitProjectArtifact({ kind: 'workflow', description: nested })).toBe(false);
  expect(explicitProjectArtifact({ kind: 'workflow', description: project })).toBe(true);
});
