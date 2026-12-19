import type { ModelInquiry } from '@relavium/shared';

export const purposeLabel = {
  worker: 'Worker assignment',
  workflow: 'Workflow role',
  synthesis: 'Final synthesis',
  authoring: 'Draft authoring',
} satisfies Record<ModelInquiry['purpose'], string>;
