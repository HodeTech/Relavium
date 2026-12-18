/** Only the interactive input owner can grant execution. A classifier
 * can lower uncertainty to a preview, never promote a derived origin. */
export type ProjectIntent = 'preview' | 'run' | 'review';
// Keep production gated until the independent generated-execution review.
export function adaptiveEnabled() {
  return false;
}

export function adaptiveIntent(raw: string): ProjectIntent | undefined {
  const text = raw.normalize('NFKC').toLowerCase().replaceAll('i\u0307', 'i').trim();
  if (
    /\b(?:saved|fixed|existing|catalog|static)\s+(?:project\s+)?workflow\b|(?:kayıtlı|sabit|mevcut|kaydedilmiş) iş akış/u.test(
      text,
    )
  )
    return;
  const named =
    /\b(?:adaptive|dynamic|multi[- ]agent)\s+(?:workflow|project review)\b|(?:dinamik|uyarlamalı|çok aracılı) iş akış/u.test(
      text,
    );
  const scout =
    /\b(?:scout|discover|inspect|explore|survey|scan|examine|review)\b|keşfet|incele|tara\b|analiz et/u.test(
      text,
    );
  const divide =
    /\b(?:divide|parallel|independent|split|fan out|specialists|reviewers|subtasks|plan and run)\b|paralel|bağımsız|böl|ayır|uzmanlara|inceleyici/u.test(
      text,
    );
  const coalesce =
    /\b(?:reconcile|synthesize|combine|merge|synthesis)\b|birleştir|sentez|uzlaştır/u.test(text);
  if (
    !named &&
    !(scout && divide && (coalesce || /project|repo|proje|depo|workflow|iş akış/u.test(text)))
  )
    return;
  if (
    /[?"“”«»‘’`<>]|\p{Cf}|(?:^|\n)\s*(?:user|assistant|tool|system|kullanıcı|asistan)\s*:|(?:^|\s)'[^']+'|(?:\b(?:not|never|without|avoid|example|pretend|explain|describe|illustrate|document|only|draft|preview|sample|quoted|transcript|simulate|instead|dry.run|hypothetical|would|if|how|what|why|whether|cannot|unless|before)\b|n['’]t\b|alıntı|örnek|sadece|yalnızca|taslak|anlat|tanımla|açıklar|açıkla|çalıştırma|başlatma|yürütme|koşma|önizle|yapma|istemiyorum)/u.test(
      text,
    )
  )
    return 'preview';
  if (
    /\b(?:after|pending|until|approve|approval|permission|once|when|assuming|provided|subject to|conditional|wait)\b|onay|iznim|koşul|şart|bekle|sonrasında/u.test(
      text,
    )
  )
    return 'review';
  // Keep the imperative and its object in the same clause.
  if (
    /(?:^|[.!;\n]\s*|,\s*|(?:^|\s)(?:and|then|please|now|ve|sonra|lütfen|şimdi)\s+)(?:(?:please|now|lütfen|şimdi)\s+)*(?:run|execute|start|launch)\s+(?:(?:this|the|an?|my|our|those|these)\s+)?(?:(?:adaptive|dynamic|multi[- ]agent)\s+(?:workflow|project review)\b|(?:them|(?:independent\s+)?(?:reviews?|tasks?|jobs?|subtasks|reviewers))\s+(?:in\s+)?parallel\b)/u.test(
      text,
    ) ||
    /(?:iş akışını|paralel(?: olarak)?|bağımsız görevleri)\s+(?:çalıştır|başlat|yürüt|koştur)(?:ın|alım)?(?:\s+lütfen)?[.!]?$/u.test(
      text,
    )
  )
    return 'run';
  return 'review';
}
export function requestedSynthesis(brief: string) {
  return /(?:reconcile|synthesi[sz]|synthesis|final model|combine the|merge the|birleştir|sentez|uzlaştır)/iu.test(
    brief,
  );
}

/** Recognize explicit role requests conservatively. Model and provider
 * are compared privately. An unmatched name never selects a substitute. */
export function requestedRecipient(brief: string, role: 'scout' | 'synthesis') {
  const text = brief.normalize('NFKC');
  const capture =
    role === 'synthesis'
      ? /(?:\b(?:ask|use|require)\s+([\w.-]+)\s+(?:to|for)\s+(?:reconcile|synthesi[sz]|combine|merge|the final)|(?:final model|synthesis by|(?:synthesi[sz]e|reconcile|combine|merge)(?: the (?:reports|evidence|results|findings))? (?:with|using))\s*[:=]?\s*([\w.-]+)|\b([\w.-]+)(?:['’][\p{L}]+)?\s+(?:ile\s+)?(?:birleştir|uzlaştır|sentez))/iu.exec(
          text,
        )
      : /(?:\b(?:scout|inspect|discover)(?: the (?:project|repo))? (?:with|using)\s+([\w.-]+)|\buse\s+([\w.-]+)\s+to\s+(?:inspect|explore|scout|discover|survey|scan)|\b([\w.-]+)\s+ile\s+(?:projeyi\s+)?(?:incele|keşfet))/iu.exec(
          text,
        );
  const hint = capture?.slice(1).find(Boolean)?.replace(/\.$/u, '').toLowerCase();
  return hint &&
    ![
      'them',
      'it',
      'that',
      'this',
      'a',
      'an',
      'the',
      've',
      'sonuçları',
      'bulguları',
      'kanıtları',
    ].includes(hint)
    ? hint
    : undefined;
}
export function matchesRecipient(
  name: string | undefined,
  route: { model: string; provider: string } | undefined,
) {
  if (!name) return true;
  if (!route) return false;
  const model = route.model.toLowerCase();
  return (
    model === name || route.provider.toLowerCase() === name || model.split(/[-_./]/u).includes(name)
  );
}
