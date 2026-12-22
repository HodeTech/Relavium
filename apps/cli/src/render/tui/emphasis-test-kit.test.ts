import { expect, it } from 'vitest';
import { styleRuns } from './emphasis-test-kit.js';

it('does not interpret the components of extended colours as emphasis or resets', () => {
  expect(styleRuns('\x1b[1;38;2;0;4;7;48;5;9;58;2;2;3;0mvalue')).toEqual([
    { text: 'value', styles: ['background', 'bold', 'colour'] },
  ]);
});
