import type { WorkMandate } from './work-mandate.js';

/** For local comparison and a proposal only. Never a dispatch authority.
 * Leave the verbatim instruction with its owner for the separate review
 * of scope, reviewer, deadline, audience, language, cost and exclusions. */
type Purpose =
  | 'explain'
  | 'preview'
  | 'discover'
  | 'review'
  | 'continue'
  | 'replace'
  | 'inspect'
  | 'save'
  | 'launch';
export interface ReviewIntent {
  readonly instruction: string;
  readonly purpose: Purpose;
  readonly count?: { readonly kind: 'exact' | 'maximum'; readonly value: number };
  readonly current: () => boolean;
}

const negativeVerb =
  /(?:incele|çalıştır|gönder|kullan|başlat|yap|kaydet|devam et|görev ver|değerlendir)(?:ma|me|mayın|meyin|madan|meden|masın|mesin)(?=$|[\s,.!])/u;
function previewOnly(text: string) {
  return (
    /["“”‘’«»'`]|(?:^|\s)>/u.test(text) ||
    /\b(?:preview|plan|only|without|no|not|never|avoid|stop|before|except|unless|instead)\b/u.test(
      text,
    ) ||
    /ön ?izle|yalnız|sadece|hariç|sakın|değil/u.test(text) ||
    negativeVerb.test(text)
  );
}

function englishReview(text: string) {
  const request = /^review (?:the |this )?(?:project|files|changes|inputs)(.*)$/u.exec(text);
  const count = request?.[1];
  return (
    count === '' ||
    (count !== undefined &&
      /^ with (?:exactly |at most )?(?:one|[1-9]\d{0,2}) (?:independent )?reviewers?$/u.test(count))
  );
}

function purpose(text: string): Purpose | undefined {
  if (
    /\b(?:explain|how|why|what|would|could|example|quote|said|means?)\b|açıkla|nasıl|neden|örnek|alıntı|demek|\?/u.test(
      text,
    )
  )
    return 'explain';
  if (previewOnly(text)) return 'preview';
  if (/^(?:save (?:this |the )?workflow|iş akışını kaydet)$/u.test(text)) return 'save';
  if (/^(?:run (?:this |the )?(?:saved )?workflow|(?:kayıtlı )?iş akışını çalıştır)$/u.test(text))
    return 'launch';
  if (/^(?:show (?:the )?(?:results|reports)|sonuçları göster|raporları göster)$/u.test(text))
    return 'inspect';
  if (/^(?:discover (?:the )?(?:scope|files)|kapsamı belirle|dosyaları bul)$/u.test(text))
    return 'discover';
  if (/^(?:continue with (?:the )?same reviewer|aynı incelemeciyle devam et)$/u.test(text))
    return 'continue';
  if (/^(?:use a fresh reviewer|yeni (?:bir )?incelemeci kullan)$/u.test(text)) return 'replace';
  if (
    englishReview(text) ||
    /^(?:projeyi|dosyaları|değişiklikleri|girdileri)(?: (?:tam olarak |en fazla )?(?:bir|[1-9]\d{0,2}) (?:bağımsız )?incelemeciyle)? incele$/u.test(
      text,
    )
  )
    return 'review';
  return undefined;
}

export function reviewIntent(work: WorkMandate, instruction: string): ReviewIntent | undefined {
  if (!work.user || work.targeted || work.textOnly || work.adaptive || instruction.length > 16_000)
    return;
  const turn = work.turn;
  const clean = instruction.normalize('NFKC').trim().replace(/[.!]$/u, '').replace(/\s+/gu, ' ');
  const english = clean.toLowerCase().replaceAll('i\u0307', 'i');
  const turkish = clean.toLocaleLowerCase('tr');
  const text = purpose(english) ? english : turkish;
  const action = purpose(text);
  if (!action) return;
  const count =
    action === 'review' &&
    /(?:^| )(one|bir|[1-9]\d{0,2}) (?:independent |bağımsız )?(?:reviewers?|incelemeciyle)(?: |$)/u.exec(
      text,
    );
  const value = count && (count[1] === 'one' || count[1] === 'bir' ? 1 : Number(count[1]));
  return Object.freeze({
    instruction,
    purpose: action,
    ...(value
      ? {
          count: Object.freeze({
            value,
            kind: /at most|en fazla/u.test(text) ? ('maximum' as const) : ('exact' as const),
          }),
        }
      : {}),
    current: () =>
      work.user && work.turn === turn && !work.textOnly && !work.adaptive && !work.targeted,
  });
}
