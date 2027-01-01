import { candidateTasks, scoreDiagnosis } from './candidate-workspaces.mjs';

// A blind, read-only diagnosis. No selected option or quoted text is executed.
const duties = ['public contract', 'implementation', 'downstream behavior', 'regression test'];
const lenses = ['normal operation', 'boundary', 'refusal', 'compatibility', 'recovery'];

// Freeze the original ambiguous comparison. In the follow-up distinguish
// a problem in today's implementation from a proposed remedy.
const objectives = {
  N01: 'Which regressions are present?',
  N02: 'Which changes would correct the failures?',
  N03: 'Which consumers need changes?',
  N04: 'Which modules require direct edits?',
  N05: 'Which implementation should replace the present one?',
  N06: 'Which strategy would satisfy the entire contract?',
  N07: 'Which condition is missing?',
  N08: 'Which policy should the corrected implementation use?',
  N09: 'Which behavior should the corrected implementation have?',
  N10: 'Which rule needs a change?',
  N11: 'Which input exposes a violation?',
  N12: 'Which observation is missing?',
};

export function diagnosisPanel(id, size, explicit = false) {
  const task = candidateTasks().find((r) => r.id === id);
  if (!task || ![1, 2, 4, 6, 20].includes(size)) throw new Error('Unavailable panel');
  const schema = {
    type: 'object',
    required: ['diagnosis', 'file', 'quote'],
    additionalProperties: false,
    properties: {
      diagnosis: { type: 'string', enum: [...task.options] },
      file: { type: 'string', enum: Object.keys(task.files) },
      quote: { type: 'string' },
    },
  };
  const packets = Array.from({ length: size }, (_, i) => {
    const focus =
      size === 1
        ? duties.join(', ')
        : size === 2
          ? duties.filter((_, j) => j % 2 === i).join(', ')
          : duties[i % 4] + ' under ' + lenses[Math.floor(i / 4)];
    return [
      'Independently diagnose the supplied faulty TypeScript. Focus on ' + focus + '.',
      (explicit
        ? objectives[id] + ' Choose ONE option.'
        : 'Choose the ONE option explaining the complete defect.') +
        ' Cite one matching source file and a literal contiguous excerpt of its current content (at least eight characters).',
      'Return only {"diagnosis":"exact option","file":"exact file name","quote":"verbatim code"}. Do not repair or run code.',
      JSON.stringify(task),
    ].join('\n');
  });
  function grade(value) {
    const votes = size === 1 ? [value] : value;
    if (!Array.isArray(votes) || votes.length !== size)
      return { complete: false, correct: 0, grounded: 0, unanimous: false };
    let correct = 0,
      grounded = 0;
    for (const v of votes) {
      if (
        !v ||
        typeof v !== 'object' ||
        Array.isArray(v) ||
        Object.keys(v).sort().join(',') !== 'diagnosis,file,quote' ||
        !task.options.includes(v.diagnosis) ||
        typeof v.file !== 'string' ||
        !Object.hasOwn(task.files, v.file) ||
        typeof v.quote !== 'string' ||
        v.quote.trim().length < 8 ||
        !task.files[v.file].includes(v.quote)
      )
        continue;
      grounded++;
      if (scoreDiagnosis(id, v.diagnosis)) correct++;
    }
    return { complete: true, correct, grounded, unanimous: correct === size };
  }
  return { schema, packets, grade };
}
