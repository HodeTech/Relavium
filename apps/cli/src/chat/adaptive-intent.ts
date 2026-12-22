import {
  directAuthoringRequest,
  directDraftSample,
  explicitlyReplacesDraft,
} from '../authoring/direct-request.js';

// These grammars are closed. No prompt text is interpolated.

function savedWorkflow(text: string) {
  return (
    /\b(?:saved|fixed|existing|catalog|static)\s+(?:(?:project|multi[- ]agent)\s+){0,2}workflow\b/u.test(
      text,
    ) ||
    /\bworkflow from (?:the |my )?catalog\b/u.test(text) ||
    /(?:kayıtlı|sabit|mevcut|kaydedilmiş) (?:çok aracılı )?iş akış/u.test(text)
  );
}

const parallelWork =
  /(?:parallel|independent) (?:reviews?|tasks?|jobs?|work(?:ers)?|agents?|checks?)/u.source;
const division = /\b(?:divide|split|fan out|plan and run|in parallel)\b/u;
const teamAction =
  /\b(?:with|using|use|assign|to|by|launch|ask|run|start|coordinate|have|delegate)(?: [\w-]+){0,4} /u
    .source;
const teamNoun = new RegExp(
  String.raw`\b(?:specialists|reviewers|subtasks|${parallelWork})\b`,
  'u',
);
const directedTeam = new RegExp(
  String.raw`${teamAction}(?:specialists?|reviewers?|subtasks?|${parallelWork})\b`,
  'u',
);
function dividesWork(text: string) {
  return (
    division.test(text) ||
    teamNoun.test(text) ||
    /paralel (?:olarak )?(?:çalıştır|yürüt|incele|görev|işler)|bağımsız (?:görev|işler|parça|incele)|\b(?:böl|ayır)\b|uzmanlara|inceleyici/u.test(
      text,
    )
  );
}
function requestsTeam(text: string) {
  return (
    division.test(text) ||
    directedTeam.test(text) ||
    /paralel (?:olarak )?(?:çalıştır|yürüt|incele)/u.test(text) ||
    /(?:görev|işler|parça|incele|ajan|uzman)\p{L}* (?:dağıt|ver|ata|böl|ayır|çalıştır|yürüt|ile)/u.test(
      text,
    ) ||
    /(?:böl|ayır)(?!\p{L})/u.test(text)
  );
}

const fileRestriction = new RegExp(
  String.raw`\bwithout\s+(?:` +
    String.raw`(?:making|applying)\s+(?:any\s+)?(?:file\s+|code\s+)?(?:changes|edits)` +
    String.raw`|(?:editing|modifying|changing|deleting|writing(?:\s+to)?)\s+(?:(?:the|any|project|source)\s+){0,2}` +
    `(?:files?|code|project|repo(?:sitory)?|workspace)` +
    String.raw`|(?:file|code)\s+(?:changes|edits|writes))` +
    String.raw`(?=\s*(?:[.!](?:\s|$)|$))`,
  'gu',
);

const deliverable = new RegExp(
  /(?:,?(?<!\s)\s+and\s+|[,.]\s+)/u.source +
    /(?:then\s+)?(?:summari[sz]e|describe|explain|document)\s+(?:(?:the|its|your|our|all)\s+)?/u
      .source +
    /(?:findings|results|reports|evidence|outcomes|recommendations|changes|conclusions)\b/u.source,
  'u',
);

function previewOnly(text: string) {
  return (
    /[?"“”«»‘’`<>]|\p{Cf}|(?:^|\s)'[^']+'/u.test(text) ||
    /(?:^|\n)[^\S\n]*(?:user|assistant|tool|system|kullanıcı|asistan)\s*:/u.test(text) ||
    /\b(?:not|never|without|tomorrow|later|tonight|avoid|example|pretend|explain|describe|illustrate|document|only|draft|preview)\b|n['’]t\b/u.test(
      text,
    ) ||
    /\b(?:sample|quoted|transcript|translate|translation|rewrite|repeat|paraphrase|grammar|summarize|proofread|test case|quotation|simulate|instead)\b/u.test(
      text,
    ) ||
    /\b(?:dry.run|hypothetical|would|if|how|what|why|whether|cannot|unless|before)\b/u.test(text) ||
    /yarın|daha sonra|çevir|tekrarla|alıntı|örnek|sadece|yalnızca|taslak|anlat|tanımla|açıklar|açıkla/u.test(
      text,
    ) ||
    /çalıştırma|başlatma|yürütme|koşma|önizle|yapma|istemiyorum/u.test(text)
  );
}

const directRun = new RegExp(
  /^(?:run|execute|start|launch) (?:(?:this|the|an?|my|our) )?/u.source +
    /(?:adaptive|dynamic) (?:workflow|project review)/u.source +
    /(?: (?:for|on) (?:this|the|my|our) (?:project|repo|repository))?(?: now)?$/u.source,
  'u',
);

const parallelRun = new RegExp(
  /^(?:use [\w.-]+ to )?(?:inspect|explore|review|scout|discover|scan) (?:the|this|my|our) (?:repo|repository|project)/u
    .source +
    /(?:,| and) (?:divide|split)(?: up)? the review(?: into independent (?:jobs|tasks))?/u.source +
    /(?:\.|,| and) (?:then )?run (?:them|(?:those |the )?(?:independent )?(?:reviews|tasks|jobs)) in parallel/u
      .source +
    /(?:\. choose effort by complexity)?/u.source +
    /(?:\. (?:ask [\w.-]+ to )?(?:reconcile|combine|synthesize) the (?:evidence|findings|results))?(?:\. run it now)?$/u
      .source,
  'u',
);

/** Only the interactive input owner can grant execution. A classifier
 * can lower uncertainty to a preview, never promote a derived origin. */
export type ProjectIntent = 'preview' | 'run' | 'review';
export function adaptiveIntent(raw: string): ProjectIntent | undefined {
  if (directDraftSample(raw) !== undefined || explicitlyReplacesDraft(raw)) return;
  const text = raw.normalize('NFKC').toLowerCase().replaceAll('i\u0307', 'i').trim();
  // A read restriction describes the requested scope. It cannot grant
  // execution. The exact imperative check below still uses the raw words.
  const namedText = text.replace(/\bread[-‐\s]only\b\s*/gu, ' ').replace(/\s+/gu, ' ');
  // Multiple agents describe a topology. Both a saved graph and a
  // workflow being drafted can use it without enabling live planning.
  const adaptive =
    /\b(?:adaptive|dynamic)\s+(?:multi[- ]agent\s+)?(?:workflow|project review)\b|(?:dinamik|uyarlamalı) (?:çok aracılı )?iş akış/u.test(
      namedText,
    );
  const multiple = /\bmulti[- ]agent\s+(?:workflow|project review)\b|çok aracılı iş akış/u.test(
    namedText,
  );
  const named = adaptive || multiple;
  if (!adaptive && (directAuthoringRequest(raw) || savedWorkflow(text))) return;
  const scout =
    /\b(?:scout|discover|inspect|explore|survey|scan|examine|review)\b|keşfet|incele|tara\b|analiz et/u.test(
      text,
    );
  const divide = dividesWork(text);
  // Reviewing the implementation of a worker pool is ordinary coding.
  // A team noun by itself is not a directive to create that team.
  const teamRequest = requestsTeam(text);
  const coalesce =
    /\b(?:reconcile|synthesize|combine|merge|synthesis)\b|birleştir|sentez|uzlaştır/u.test(text);
  // A report or projection is not a project reference. Include Turkish
  // case and possessive endings without matching the English stems.
  const projectScope =
    /(?<![\p{L}\p{M}\p{N}_])(?:projects?|repos?|repositor(?:y|ies)|workflows?)(?![\p{L}\p{M}\p{N}_])/u.test(
      text,
    ) ||
    /(?<![\p{L}\p{M}\p{N}_])(?:proje(?:[dlmnsyt]\p{L}*)?)(?![\p{L}\p{M}\p{N}_])/u.test(text) ||
    /(?<![\p{L}\p{M}\p{N}_])(?:depo(?:(?:[dlmny]|su)\p{L}*)?|iş akış\p{L}*)(?![\p{L}\p{M}\p{N}_])/u.test(
      text,
    );
  if (!named && !(scout && divide && teamRequest && (coalesce || projectScope))) return;
  const scoped = /^(?:please\s+)?(?:run|execute|start|launch)\b/u.test(text)
    ? text
        .replace(/\bread[-‐\s]only\b/gu, 'read-restricted')
        // A standalone request for pre-start approval still needs the
        // plan card. Leave every other "before" and negative clause intact.
        .replace(
          /([.!]\s+)ask for approval before starting(?=\s*(?:[.!](?:\s|$)|$))/u,
          '$1ask for approval',
        )
        // Only a complete, sentence-final file restriction qualifies.
        // A coordinated negation can also forbid execution itself.
        .replace(fileRestriction, 'read-restricted')
        // A deliverable of this run still requires scope review. Keep
        // unrelated examples, negations and preview qualifiers intact.
        .replace(deliverable, '')
        .replace(
          /(\b(?:limited to|restricted to|scoped to|confined to|on|in|under)\s+[\p{L}\p{N}_./-]+)\s+only(?=\s*[.!]?$)/u,
          '$1',
        )
    : text;
  if (
    previewOnly(
      // An internal Turkish suffix on a recipient is not a closing
      // quotation. Preserve all enclosing punctuation and negations.
      scoped.replace(
        /(?<=[\p{L}\p{M}\p{N}])’(?=y?l[ae]\s+(?:projeyi\s+)?(?:incele|keşfet|birleştir|uzlaştır|sentez))/gu,
        "'",
      ),
    )
  )
    return 'preview';
  if (scoped !== text) return 'review';
  if (
    /\b(?:after|pending|until|approve|approval|permission|once|when|assuming|provided|subject to|conditional|wait)\b|onay|iznim|koşul|şart|bekle|sonrasında/u.test(
      text,
    )
  )
    return 'review';
  // An explicit delegation tool takes precedence over a description
  // of parallel work. A named workflow or discovery followed by
  // planning still needs the project review. Never lift a preview.
  if (
    !named &&
    /^(?:(?:please|lütfen)\s+)?(?:(?:use|call|run|invoke)\s+)?(?:delegate_task|invoke_agent)\b/u.test(
      text,
    ) &&
    !/\b(?:split|divide|fan out|plan|workflow|break down|subtasks)\b|iş akış|(?:böl|ayır)\b/u.test(
      text,
    )
  )
    return;
  if (multiple && !adaptive) return 'review';
  // A substring cannot confer execution authority. Accept complete
  // requests only. Leave extra clauses for review of the actual plan.
  const brief = text
    .replace(/\s+/gu, ' ')
    .replace(/^(?:please|lütfen|şimdi) /u, '')
    .replace(/[.!]$/u, '');
  if (
    directRun.test(brief) ||
    parallelRun.test(brief) ||
    /^(?:(?:dinamik|uyarlamalı) iş akışını|projeyi (?:keşfet|incele), görevleri bağımsız parçalara (?:böl|ayır) ve paralel(?: olarak)?) (?:çalıştır|başlat|yürüt|koştur)(?:ın|alım)?(?: lütfen)?$/u.test(
      brief,
    )
  )
    return 'run';
  return 'review';
}

type Role = 'scout' | 'synthesis' | 'review';

// The same duty vocabulary applies to each member of a coordinated
// exclusion. Only these closed patterns (never user input) form the regex.
const dutyNoun = [
  /scout(?:ing)?|discovery|inspect|explore/u.source,
  /synthesis|synthesi[sz]e|final (?:model|agent|step|synthesis|answer)|combine|merge|reconcile/u
    .source,
  /review jobs|reviews?|reviewers?/u.source,
].join('|');
// Match only at the start of a gap, including gaps left when earlier directives were stripped.
const nextDuty =
  /(?:,\s*(?:(?:and|or)\s+)?|(?<!\s)\s+(?:and|or)\s+)/u.source +
  /(?:(?:for|as|to)\s+)?(?:the\s+)?/u.source;
const duties = [
  String.raw`\s+(?:for|as|to)\s+(?:(?:the|all|a)\s+)?(${dutyNoun})\b`,
  ...Array.from({ length: 2 }, () => String.raw`(?:${nextDuty}(${dutyNoun})\b)?`),
].join('');
// A coordinated list ends before the next instruction. Its conjunction,
// article and preposition cannot themselves be parsed as a model name.
const nameJoin =
  String.raw`(?:,\s*(?:(?:and|or|nor)\s+)?|` + String.raw`(?<!\s)\s+(?:and|or|nor)\s+)`;
const nameArticle = /(?:(?:the|an?)\s+)?/u.source;
const excludedModel = String.raw`${nameArticle}(?!(?:${dutyNoun}|using|use|including|a|the|any|final|separate|an|by|with|and|or|nor)\b)[\w.-]+(?:\s+(?:model|agent|provider)\b)?`;
const anotherName = String.raw`${nameJoin}(?!(?:ask|choose|require|select|assign|then|run|skip|avoid|do|never|not)\b)`;
const modelList = `(${excludedModel}(?:${anotherName}${excludedModel})*)`;
// In "no reviews by A and B for synthesis", B starts a new assignment.
// In "do not use A and B for synthesis", the shared duty applies to both.
const repeatedBy = /(?:(?:by|with|using)\s+)?/u.source;
const byList = String.raw`(${excludedModel}(?:${anotherName}${repeatedBy}${excludedModel}(?![\w.-]|\s+(?:for|as|to)\b))*)`;
const englishNames = new RegExp(
  String.raw`(?:^|${nameJoin}${repeatedBy})${nameArticle}([\w.-]+)`,
  'giu',
);
const excludeDutyRecipient = new RegExp(
  String.raw`\b(?:no|not|never|don['’]t|avoid|skip|without|omit|exclude)\s+(?:(?:use|using|include|including|choose|choosing|assign|assigning|require|requiring)\s+)?(?:(?:the|an?|any)\s+)?(${dutyNoun}|synthesi[sz]ing|reconciling|combining|merging)(?:\s+the\s+(?:results|findings|reports|evidence|project|repo))?\s+(?:with|using|by)\s+${byList}`,
  'giu',
);
const negativeCommand =
  String.raw`\b(?:(?:not|never|don['’]t|avoid|skip|without)\s+` +
  /(?:use|using|include|including|choose|choosing|assign|assigning|require|requiring|ask|asking)/u
    .source +
  String.raw`|exclude|omit|avoid|skip)\s+`;
// A complete role phrase belongs to the synthesis rule. In particular,
// "a dedicated final model" must not lose its negation to a model named
// "dedicated". Keep the same grammar at extraction and admission.
const synthesisRole =
  /(?:(?:an?|the|any|separate|additional|extra|dedicated|new|final)\s+){0,4}/u.source +
  /(?:synthesi[sz]\w*|reconcil\w*|final\s+(?:model|agent|step|call)|combining|combine|merge)\b/u
    .source;
const synthesisDirective =
  /(?:(?:use|using|include|including|require|requiring|add|adding|choose|choosing|change|changing|assign|assigning|ask|asking)\s+)?/u
    .source + synthesisRole;
const excludeSynthesis = new RegExp(
  String.raw`\b(?:no|without|skip|omit|exclude|avoid|never|not|don['’]t)\s+${synthesisDirective}`,
  'u',
);
const excludeRecipient = new RegExp(
  `${negativeCommand}(?!${synthesisDirective})${modelList}(?:${duties})?`,
  'giu',
);
const excludeFromRole = new RegExp(String.raw`\bno\s+${modelList}${duties}`, 'giu');

// Share Turkish case markers and verb boundaries across both passes.
// A formal negative such as "sentezlemeyin" must never match "sentezle".
const wordEnd = /(?![\p{L}\p{M}\p{N}_])/u.source;
const nameStart = /(?<![\p{L}\p{M}\p{N}_.-])/u.source;
const turkishName = /([\p{L}\p{M}\p{N}_.-]+)/u.source;
const negativeEnding = /(?:y[ıi]n(?:[ıi]z)?|y[ae]l[ıi]m)?/u.source;
const instrumental = /(?:['’]y?l[ae]|(?<!\s)\s+(?:ile|ajanıyla|modeliyle|(?:ajanı|modeli)\s+ile))/u
  .source;
const receiver = String.raw`${nameStart}${turkishName}${instrumental}\s+(?:(?:projeyi|sonuçlar[ıi]|bulgular[ıi]|raporlar[ıi]|kan[ıi]tlar[ıi])\s+)?`;
const receiverVerbs = /incele|keşfet|birleştir|uzlaştır|sentez yap|sentezle/u.source;
const excludeTurkishReceiver = new RegExp(
  `${receiver}(${receiverVerbs})m[ae]${negativeEnding}${wordEnd}`,
  'giu',
);
const positiveEnding = /(?:y?[ıiuü]n(?:[ıiuü]z)?|y?[ae]l[ıi]m)?/u.source;
const requestedTurkishReceiver = new RegExp(
  String.raw`${receiver}(${receiverVerbs}|sentez(?!\s+yap))${positiveEnding}${wordEnd}`,
  'giu',
);
const turkishDuty = /sentezde|incelemelerde|keşifte/u.source;
const turkishRole =
  /sentez|birleştirme|inceleme\p{L}*|keşif|(?:son|nihai|final) (?:model|ajan|yanıt)/u.source;
const turkishJoin = /(?<!\s)\s+(?:ve|veya|ya da)\s+/iu;
const turkishAssignment = String.raw`(?:${turkishDuty}|(?:${turkishRole})\s+(?:için|olarak))`;
const turkishDuties = `${turkishAssignment}(?:${turkishJoin.source}${turkishAssignment}){0,2}`;
// In "Grok ile incele ve Savant kullanma", the conjunction joins two
// instructions. The preceding imperative belongs to the positive one.
const turkishModel =
  `(?!(?:${receiverVerbs}|yap)${positiveEnding}${wordEnd})` +
  /[\p{L}\p{M}\p{N}_.-]+(?:['’]y?[ıiuü]|\s+(?:modeli|ajanı)(?:n[ıi])?)?/u.source;
const turkishNegative = `(?:(?:kullanma|seçme|atama)${negativeEnding}|olmasın|istemi(?:yorum|yoruz))${wordEnd}`;
// Always consume a full candidate list, even without a trailing negative.
// Backtracking to retry every suffix of a long positive list is quadratic.
const turkishCandidates = new RegExp(
  nameStart +
    String.raw`(?:(${turkishDuties})\s+)?` +
    `(${turkishModel}(?:${turkishJoin.source}${turkishModel})*)` +
    String.raw`(?:\s+(${turkishDuties}))?` +
    String.raw`(?:\s+(${turkishNegative}))?`,
  'giu',
);
const turkishNames = new RegExp(`(?:^|${turkishJoin.source})${turkishName}`, 'giu');
const turkishRoleWord = /^(?:son|nihai|final|model|modeli|ajan|ajanı|sentez|birleştirme)$/iu;
const excludeTurkishSynthesis = new RegExp(
  `(?:(?:(?:son|nihai|final) (?:modeli?|ajanı?)|sentez|birleştirme) (?:olmasın|istemiyorum|yok|(?:yapma|kullanma|ekleme|seçme)${negativeEnding})|` +
    `(?:sonuçları|bulguları) (?:birleştirme|uzlaştırma)${negativeEnding})${wordEnd}`,
  'u',
);

function excludedRole(job: string): Role {
  if (/^(?:scout|discover|inspect|explore|keş|incele$)/iu.test(job)) return 'scout';
  return /^(?:review|inceleme)/iu.test(job) ? 'review' : 'synthesis';
}

/** Remove only explicit negative directives, preserving the rest of the
 * sentence for positive assignment. Excluding a recipient does not
 * exclude the entire role. An unqualified exclusion applies to all roles. */
function recipientConstraints(brief: string, role: Role) {
  const excluded = new Set<string>();
  const exclude = (name: string, duty?: string, second?: string, third?: string) => {
    const model = name.toLowerCase().replace(/\.$/u, '');
    const applies = (job: string | undefined) => job !== undefined && role === excludedRole(job);
    if (!duty || applies(duty) || applies(second) || applies(third)) excluded.add(model);
    return ' ';
  };
  const excludeNamed = (
    phrase: string,
    names: string,
    first?: string,
    second?: string,
    third?: string,
  ) => {
    // "Use A to review the project" binds discovery. "A for reviews"
    // binds the subsequent reviewers. Apply the same mapping on retraction.
    const duty =
      first?.toLowerCase() === 'review' && /\bto\s+review\b/iu.test(phrase) ? 'scout' : first;
    for (const [, name] of names.matchAll(englishNames)) {
      if (name) exclude(name, duty, second, third);
    }
    return ' ';
  };
  const positive = brief
    .normalize('NFKC')
    .replaceAll('İ', 'i')
    // Keep a single separator between tokens before scanning coordination.
    // A long gap inside a duty must not be searched again at each offset.
    .replace(/\s+/gu, ' ')
    // Consume the entire role-first phrase before a generic negative
    // command can mistake its duty for a model or leave a positive tail.
    .replace(excludeDutyRecipient, (_: string, duty: string, names: string) =>
      excludeNamed('', names, duty),
    )
    .replace(excludeRecipient, excludeNamed)
    .replace(excludeFromRole, excludeNamed)
    .replace(
      /(?<![\p{L}\p{M}\p{N}_.-])((?:son|nihai|final) (?:model|ajan|yanıt)|sentez(?:de| için)|incelemelerde|keşifte)\s+([\p{L}\p{M}\p{N}_.-]+)(?: modeli)?\s+olmasın(?!\p{L})/giu,
      (_: string, duty: string, name: string) => exclude(name, duty),
    )
    .replace(
      turkishCandidates,
      (
        phrase: string,
        prefix: string | undefined,
        names: string,
        suffix?: string,
        negative?: string,
      ) => {
        if (!negative) return phrase;
        const roles = (prefix ?? suffix)?.split(turkishJoin);
        const recipients = [...names.matchAll(turkishNames)];
        if (recipients.some((match) => turkishRoleWord.test(match[1] ?? ''))) return phrase;
        for (const [, name] of recipients) {
          if (name) exclude(name, roles?.[0], roles?.[1], roles?.[2]);
        }
        return ' ';
      },
    )
    .replace(excludeTurkishReceiver, (_: string, name: string, duty: string) =>
      exclude(name, duty),
    );
  const requested = positiveRecipient(positive, role, excluded);
  return { positive, excluded, requested };
}

/** Derive the planner constraint and the admission check from one choice.
 * A file restriction in a different clause does not negate synthesis. */
export function synthesisPreference(brief: string) {
  return synthesisRule(recipientConstraints(brief, 'synthesis'));
}
function synthesisRule({ positive, requested }: ReturnType<typeof recipientConstraints>) {
  const text = positive
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll('i\u0307', 'i')
    .replace(/\s+/gu, ' ');
  if (excludeSynthesis.test(text) || excludeTurkishSynthesis.test(text)) return 'excluded';
  // Align the opening schema with the same named-role check used at admission.
  if (requested) return 'required';
  return /(?:reconcile|synthesi[sz]|synthesis|final model|combine the|merge the|birleştir|sentez|uzlaştır)/u.test(
    text,
  )
    ? 'required'
    : 'optional';
}

// Recognize a bounded noun phrase. A quantifier needs a count and
// a team noun in this clause. A lone name stays a recipient.
const teamLabel = new RegExp(
  String.raw`^(?:(?!(?:and|or|then|but|with|using|by|for|as)\b)[\p{L}\p{N}_-]+ ){0,5}` +
    `(?:agents?|reviewers?|specialists?|workers?` +
    `|reviews?|checks?|tasks?|jobs?` +
    String.raw`|teams?|passes|models?|scouts?)\b`,
  'u',
);
function teamDescription(phrase: string) {
  const words = phrase
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(
      /^(?:at (?:most|least)|up to|(?:more|less|fewer) than|(?:a )?(?:minimum|maximum) of|between|from|about|roughly|around|approximately|exactly) /u,
      '',
    );
  const count = /^(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) /u;
  let rest = words.replace(count, '');
  if (rest !== words) {
    const range = rest.replace(/^(?:and|or|to) /u, '');
    if (range !== rest && count.test(range)) rest = range.replace(count, '');
  } else {
    rest = words.replace(
      /^(?:multiple|several|independent|parallel|separate|speciali[sz]ed|different|dedicated|additional|concurrent|read-only) /u,
      '',
    );
    if (rest === words) return false;
  }
  return teamLabel.test(rest);
}

/** Recognize explicit role requests conservatively. Model and provider
 * are compared privately. An unmatched name never selects a substitute. */
export function requestedRecipient(brief: string, role: Role) {
  return recipientConstraints(brief, role).requested;
}

export function recipientAllowed(
  brief: string,
  role: Role,
  route: { model: string; provider: string } | undefined,
) {
  const constraints = recipientConstraints(brief, role);
  if (role === 'synthesis' && synthesisRule(constraints) === 'excluded') return !route;
  const { requested, excluded } = constraints;
  return (
    matchesRecipient(requested, route) &&
    ![...excluded].some((name) => matchesRecipient(name, route))
  );
}

const assignments = new RegExp(
  /(?:^|[,;:]\s*|\b(?:ask|use|using|choose|require|assign|select|with|and|then)\s+)([\w.-]+)/u
    .source +
    String.raw`\s+(?:for|as)\s+(?:(?:the|all|our|my|a)\s+)?` +
    /(scout(?:ing)?|discovery|synthesis|synthesi[sz]er|final (?:model|synthesis|answer)|reviews?|reviewers?|review jobs)\b/u
      .source,
  'giu',
);
const groupBy = new RegExp(
  /\b(?:split|divide|organi[sz]e|group|separate|partition|arrange|sort|break\s+down)(?:\s+up)?\s+/u
    .source +
    /(?:(?:the|these|our|my|all)\s+)?/u.source +
    /(?:(?:independent|parallel|project|code|peer)\s+)?(?:reviews?|reviewers?)\s+by\b/u.source,
  'giu',
);
const reviewRecipient = new RegExp(
  String.raw`(?:\b(?:ask|use|require)\s+([\w.-]+)\s+(?:for (?:all |the )?(?:reviews|reviewers|review jobs)|to (?:perform|run|do) (?:the |all )?reviews)` +
    String.raw`|\b(?:reviewers?|reviews?) (?:with|using|by) ([\w.-]+)` +
    String.raw`|\b(?:reviewer model|review model)\s*(?:[:=]\s*)?([\w.-]+))`,
  'giu',
);
const synthesisRecipient = new RegExp(
  String.raw`(?:\b(?:ask|use|require)\s+([\w.-]+)\s+(?:to|for)\s+(?:reconcile|synthesi[sz]|combine|merge|the final)` +
    `|(?:final model|synthesis by|` +
    `(?:synthesi[sz]e|reconcile|combine|merge)` +
    String.raw`(?: the (?:reports|evidence|results|findings))? (?:with|using))\s*(?:[:=]\s*)?([\w.-]+))`,
  'giu',
);
const scoutRecipient = new RegExp(
  String.raw`(?:\b(?:scout|inspect|discover)(?: the (?:project|repo))? (?:with|using)\s+([\w.-]+)` +
    String.raw`|\buse\s+([\w.-]+)\s+to\s+(?:inspect|explore|review|scout|discover|survey|scan))`,
  'giu',
);
const recipientPatterns = {
  scout: scoutRecipient,
  review: reviewRecipient,
  synthesis: synthesisRecipient,
};
function assignmentRole(duty: string): Role {
  if (/^(?:scout|discovery)/iu.test(duty)) return 'scout';
  return /^review/iu.test(duty) ? 'review' : 'synthesis';
}
function turkishRecipient(text: string, role: Role, excluded: ReadonlySet<string>) {
  // In Turkish the receiver takes an instrumental marker. A word
  // before the verb alone is usually the object. In particular, ASCII
  // word boundaries can split the ending of 'ajanıyla' into a name.
  if (role !== 'review') {
    for (const [, name, verb] of text.matchAll(requestedTurkishReceiver)) {
      if (
        !name ||
        !verb ||
        excluded.has(name.toLowerCase()) ||
        /^(?:bir|aynı|başka|ajan|ajanı|model|modeli|ve|o|bu|şu)$/iu.test(name)
      )
        continue;
      if ((role === 'scout') === /^(?:incele|keşfet)$/iu.test(verb)) return name.toLowerCase();
    }
  }
  return undefined;
}
function scopeQualifier(token: string, hint: string, after: string) {
  // A negative determiner qualifies the whole scope phrase. The
  // object can be arbitrary (e.g. "with no file changes"). Preserve
  // isolated names such as "Reviews by Zero." and explicit roles.
  if (
    /^(?:no|neither|zero|0)$/iu.test(token) &&
    /^\s+(?!(?:and|or|then|but|for|as|on|to)\b)[\p{L}\p{N}_]/iu.test(after)
  )
    return true;
  // Effort and scope qualifiers modify the work. They do not name
  // models. A separate directive can still name a model like High.
  if (
    /^\s+(?:reasoning\s+)?effort\b/iu.test(after) ||
    /^(?:effort|focus|attention|emphasis|priority|care|scope|constraints?|details?|instructions?|feedback|read-only)$/iu.test(
      hint,
    ) ||
    (/^(?:special|extra|particular|strict|full|limited|maximum|minimum|thorough|detailed|high|low|medium)$/iu.test(
      hint,
    ) &&
      /^\s+(?:attention|care|focus|detail|reasoning|emphasis|scope|priority|access|tools?|checks?)\b/iu.test(
        after,
      ))
  )
    return true;
  return teamDescription(token + after);
}
function isIndirectAssignment(match: RegExpExecArray, role: Role) {
  return (
    (role === 'review' && match[2]) ||
    (role === 'scout' && match[1]) ||
    (role === 'synthesis' && match[2] && /(?:with|using|by)\s+\S+$/iu.test(match[0]))
  );
}

function positiveRecipient(normalized: string, role: Role, excluded: ReadonlySet<string>) {
  // Resolve named assignments before generic phrases. In "review with
  // A for discovery and B for synthesis", neither name binds reviewers.
  let required: string | undefined;
  const remaining = normalized.replace(
    assignments,
    (phrase: string, model: string, duty: string) => {
      if (/^(?:it|them|that|this|the|a|an)$/iu.test(model)) return phrase;
      const target = assignmentRole(duty);
      if (target === role && !excluded.has(model.toLowerCase())) required ??= model.toLowerCase();
      return ' ';
    },
  );
  if (required) return required;
  const text =
    role === 'review'
      ? remaining.replace(
          // The grouping verb owns "by", whatever dimension follows.
          // Do not discard later explicit recipient instructions.
          groupBy,
          'grouped by',
        )
      : remaining;
  const turkish = turkishRecipient(text, role, excluded);
  if (turkish) return turkish;
  const pattern = recipientPatterns[role];

  for (const match of text.matchAll(pattern)) {
    const token = match.slice(1).find(Boolean);
    const hint = token?.replace(/\.$/u, '').toLowerCase();
    if (
      !hint ||
      excluded.has(hint) ||
      [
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
    )
      continue;
    // A preposition may introduce team size and composition, without
    // naming a recipient. Continue scanning for an actual model clause.
    // Explicit directives like "Use Two for reviews" remain binding.
    if (token && isIndirectAssignment(match, role)) {
      const end = match.index + match[0].length;
      const after = text.slice(end, end + 128);
      if (scopeQualifier(token, hint, after)) continue;
    }
    return hint;
  }
  return undefined;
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
