import { expect, it } from 'vitest';
import { WorkMandate } from './work-mandate.js';
import { reviewIntent } from './review-intent.js';

it.each([
  ['Review the files with exactly 6 independent reviewers.', 'review', 'exact', 6],
  ['Dosyaları en fazla 4 incelemeciyle incele.', 'review', 'maximum', 4],
  ['Review changes with at most 20 reviewers', 'review', 'maximum', 20],
  ['Projeyi bir incelemeciyle incele', 'review', 'exact', 1],
  ['Continue with the same reviewer', 'continue'],
  ['Aynı incelemeciyle devam et', 'continue'],
  ['AYNI İNCELEMECİYLE DEVAM ET', 'continue'],
  ['DOSYALARI EN FAZLA 4 İNCELEMECİYLE İNCELE.', 'review', 'maximum', 4],
  ['Use a fresh reviewer', 'replace'],
  ['Yeni bir incelemeci kullan', 'replace'],
  ['Do not review the files', 'preview'],
  ['Projeyi inceleme', 'preview'],
  ['Projeyi değerlendirmeyin', 'preview'],
  ['Projeyi kaydetmeden incele', 'preview'],
  ['Projeyi incelemesin', 'preview'],
  ['> review files', 'preview'],
  ['Review project unless instructed otherwise', 'preview'],
  ['Review files with exactly 999 independent reviewers', 'review', 'exact', 999],
  ['Review files with 1000 reviewers', undefined],
  ['Projeyi 0 incelemeciyle incele', undefined],
  ['“Review the project”', 'preview'],
  ['"Projeyi incele"', 'preview'],
  ['Preview the review', 'preview'],
  ['Yalnızca ön izleme', 'preview'],
  ['Review the files?', 'explain'],
  ['Nasıl çalışır?', 'explain'],
  ['Discover the scope', 'discover'],
  ['Kapsamı belirle', 'discover'],
  ['Show reports', 'inspect'],
  ['Sonuçları göster', 'inspect'],
  ['Save the workflow', 'save'],
  ['İş akışını kaydet', 'save'],
  ['Run the saved workflow', 'launch'],
  ['Kayıtlı iş akışını çalıştır', 'launch'],
  ['The project', undefined],
  ['Proje kapsamı', undefined],
  ['Review the files with 1 reviewer and start 9 more', undefined],
] as const)('classifies %s without dispatch', (...args) => {
  const [input, purpose, kind, count] = args;
  const work = new WorkMandate();
  const end = work.begin('user');
  const hint = reviewIntent(work, input);
  expect(hint?.purpose).toBe(purpose);
  expect(hint?.count).toEqual(count === undefined ? undefined : { kind, value: count });
  if (hint) {
    expect(hint.instruction).toBe(input);
    expect(hint.current()).toBe(true);
  }
  end();
  if (hint) expect(hint.current()).toBe(false);
});
it('never projects a new instruction from a relay, file or automatic delivery', () => {
  const work = new WorkMandate();
  for (const origin of ['derived', 'assignment', 'automatic', 'attachment'] as const) {
    const end = work.begin(origin);
    expect(reviewIntent(work, 'Review the files')).toBeUndefined();
    end();
  }
});
