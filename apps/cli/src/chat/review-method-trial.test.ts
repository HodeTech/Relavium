import { expect, it } from 'vitest';
import { scriptedProvider, textTurn } from './test-support.js';
import {
  tasks,
  variants,
  gradeProbes,
  runMethodTrial,
} from './review-method-trial.test-support.js';

it.each(['root', 'review-worker'] as const)(
  'checks the complete method matrix at dispatch for %s',
  async (audience) => {
    for (const task of tasks)
      for (const variant of variants) {
        const questions: string[] = [];
        const result = await runMethodTrial({
          task,
          variant,
          audience,
          provider: scriptedProvider(
            [textTurn(JSON.stringify(task.expected))],
            'deepseek',
            (request) => {
              const message = request.messages.at(-1);
              const part = message?.role === 'user' ? message.content.at(-1) : undefined;
              if (part?.type === 'text') questions.push(part.text);
            },
          ),
          keyFor: () => 'fixture',
        });
        expect(questions).toEqual(['Measurements: ' + task.probes]);
        expect(result).toMatchObject({
          settled: true,
          calls: 1,
          correct: 3,
          complete: true,
          selection: task.selection,
        });
        expect(result.withMethod).toBe(
          variant === 'automatic'
            ? task.subject === 'latency'
            : variant !== 'mandatory' && task.subject !== 'duration',
        );
      }
  },
);
it('scores actual probes and rejects incomplete decisions', () => {
  const labels = tasks[0].expected;
  for (const invalid of [
    '',
    '[true,false]',
    '[true,false,false,false]',
    '[true,0,false]',
    '[true,false,false] ok',
  ])
    expect(gradeProbes(invalid, labels)).toEqual({ complete: false, correct: 0 });
  expect(gradeProbes('[false,true,false]', labels)).toEqual({ complete: true, correct: 1 });
});
