import { RelaviumError } from '@relavium/shared';

/** Admission failure before a review can claim work. Messages never
 * reproduce an observation, supplied text or a recipient identity. */
export class ReviewAdmissionError extends RelaviumError {
  constructor(
    readonly code: 'invalid_review' | 'review_capacity' | 'review_authority',
    message: string,
  ) {
    super(message);
    this.name = 'ReviewAdmissionError';
  }
}
