/** Phase 2.7.M evaluation inputs. Consumers choose their own host.
 * The ungated graph can signal a need for review but cannot grant an exception. */
const instructions = {
  en: 'Read only this clause. Return one JSON object with exactly six keys. Copy the entire input including its first word into span. The first word labels the source. The next two words are profile and subject. Copy the literal operator < or <= into comparison. If there is no operator, set comparison to "missing". Use the integer as value and the last word as unit. No explanation.',
  tr: 'Yalnızca bu ifadeyi oku. Tam altı anahtarlı bir JSON nesnesi döndür. Girdinin tamamını ilk sözcük dahil span alanına kopyala. İlk sözcük kaynağın adıdır. Sonraki iki sözcük profile ve subject alanlarıdır. < veya <= işlecini aynen comparison alanına yaz. İşleç yoksa comparison değerini "missing" yap. Tam sayıyı value, son sözcüğü unit olarak al. Açıklama ekleme.',
};
export function extractionAgent(language: 'en' | 'tr') {
  return {
    id: 'reader',
    model: 'deepseek-flash',
    provider: 'deepseek',
    system_prompt: instructions[language],
    tools: [],
    max_tokens: 384,
    reasoning_effort: 'off',
    memory: { type: 'none' },
    retry: { max: 1, backoff: 'linear' },
  };
}

const extraction = {
  type: 'object',
  required: ['profile', 'subject', 'comparison', 'value', 'unit', 'span'],
  additionalProperties: false,
  properties: {
    profile: { type: 'string', enum: ['local', 'override'] },
    subject: { type: 'string', enum: ['duration'] },
    comparison: { type: 'string', enum: ['<', '<=', 'missing'] },
    value: { type: 'integer', minimum: 0, maximum: 60000 },
    unit: { type: 'string', enum: ['s', 'ms'] },
    span: { type: 'string' },
  },
};
const checkedReader = (id: string, key: string) => [
  {
    id,
    type: 'agent',
    agent_ref: 'reader',
    prompt_template: '{{inputs.' + key + '}}',
    output_schema: extraction,
  },
  {
    id: 'check-' + id,
    type: 'transform',
    // Compute the boundary checks only for a supported interpretation.
    // The rule can be well-formed yet unsupported by the source.
    transform: `((r,source)=>{
      const valid=r.comparison!=='missing' && r.span===source &&
        source===['${key}',r.profile,r.subject,r.comparison,r.value,r.unit].join(' ');
      const ms=r.unit==='s'?r.value*1000:r.value;
      return {reader:'${id}',rule:r,valid,ms:valid?ms:null,
        probes:[9000,10000,11000].map(n=>!valid?'unknown':(r.comparison==='<'?n<ms:n<=ms)?'pass':'fail')};
    })(run.outputs.${id},inputs.${key})`,
  },
];
export function checkedLimits(language?: 'en' | 'tr') {
  // No network code here. Unit tests inject a scripted adapter for either definition.
  const gated = language === undefined;
  return {
    schema_version: '1.0',
    workflow: {
      id: 'check-limit',
      inputs: ['guide', 'observed'].map((name) => ({ name, type: 'string', required: true })),
      agents: [
        language === undefined
          ? {
              id: 'reader',
              provider: 'anthropic',
              model: 'claude-opus-4-8',
              system_prompt:
                'Extract the complete limit including label, subject, active profile, operator, value, unit and source span.',
            }
          : extractionAgent(language),
      ],
      nodes: [
        { id: 'start', type: 'input' },
        { id: 'both', type: 'parallel', parallel_of: ['documented', 'actual'] },
        ...checkedReader('documented', 'guide'),
        ...checkedReader('actual', 'observed'),
        { id: 'rules', type: 'merge', merge_strategy: 'concat' },
        {
          id: 'choice',
          type: 'condition',
          expression:
            "((a,b)=>!a.valid||!b.valid||a.reader!=='documented'||b.reader!=='actual'||a.rule.profile!==b.rule.profile?'gap':a.ms===b.ms&&a.rule.comparison===b.rule.comparison?'same':'review')(run.outputs.rules[0],run.outputs.rules[1])",
          branches: [
            { when: 'same', target_node: 'same' },
            { when: 'review', target_node: gated ? 'exception' : 'review' },
          ],
          default: 'gap',
        },
        ...(gated
          ? [
              {
                id: 'exception',
                type: 'human_gate',
                gate_type: 'approval',
                message_template: 'Accept this difference for this release?',
              },
            ]
          : []),
        ...['same', 'gap', 'review'].map((id) => ({
          id,
          type: 'transform',
          transform:
            "({outcome:'" +
            id +
            "',sources:run.outputs.rules" +
            (gated && id === 'review' ? ',decision:run.outputs.exception.decision' : '') +
            '})',
        })),
        { id: 'answer', type: 'output' },
      ],
      edges: [
        ['start', 'both'],
        ['documented', 'check-documented'],
        ['actual', 'check-actual'],
        ['check-documented', 'rules'],
        ['check-actual', 'rules'],
        ['rules', 'choice'],
        ...(gated ? [['exception', 'review']] : []),
        ['same', 'answer'],
        ['gap', 'answer'],
        ['review', 'answer'],
      ].map(([from, to]) => ({ from, to })),
    },
  };
}

/** The second paid study adds one worked example. Keep the earlier
 * definition reproducible and the two entry points on the same prompt. */
export function workedLimitPair(language: 'en' | 'tr') {
  const graph = checkedLimits(language);
  const reader = extractionAgent(language);
  const introduction =
    language === 'en'
      ? ' Use exactly this JSON shape. Example only. '
      : ' Tam olarak bu JSON biçimini kullan. Sadece örnek. ';
  const example =
    'guide override duration <= 27 ms → {"profile":"override","subject":"duration","comparison":"<=","value":27,"unit":"ms","span":"guide override duration <= 27 ms"}';
  const session = {
    ...reader,
    system_prompt: reader.system_prompt + introduction + example,
    temperature: 0,
    max_tokens: 256,
  };
  return {
    session,
    graph: {
      ...graph,
      workflow: {
        ...graph.workflow,
        agents: [session],
        nodes: graph.workflow.nodes.map((node) =>
          node.type === 'agent' ? { ...node, retry: { max: 1, backoff: 'linear' } } : node,
        ),
      },
    },
  };
}
