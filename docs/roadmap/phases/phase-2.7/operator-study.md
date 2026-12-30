# Operator study for Phase 2.7

> Protocol only · No participants observed · [Qualification results](qualification-results.md) · [Decision thresholds](../phase-2.7-agent-workflow-coordination.md#promotion-criteria)

## Question

Can someone find an unresolved comparison and a decision blocking a
workflow, explain what each one prevents and choose a safe next action
without spending or granting access by mistake?

Use the [release review](../phase-2.7-agent-workflow-coordination.md#a-release-review-that-must-work-end-to-end)
and [workflow decision](../phase-2.7-agent-workflow-coordination.md#two-gate-matrix)
in a local training project. Run the actual candidate in both
[interactive hosts](../phase-2.7-agent-workflow-coordination.md#p27-l).
Use a controlled provider with no external account or live resources.
Disable external effects. Test each dry run on a fresh training home.
Keep the answer key and expected counts out of participant prompts.
Designate one facilitator and a second scorer. Record access
requirements and get consent before starting. Use anonymous codes.

## Before the session

- Record the packaged build, installation type, configuration,
  operating system, terminal, renderer, language and assistive
  technology. Record the actual clock source and any stalls.
- Select at least eight people, including new and experienced users,
  keyboard-only users and people who use a screen reader. Assign four
  to start with Home and four to start with standalone chat. Within
  each set alternate which task comes first. Balance experience,
  language and input method across orders. For a larger sample keep
  those groups balanced. Do not substitute automation for people.
- Start at 80 × 24. Use inline mode with `--no-alt-screen` for screen
  readers on both hosts. Include a narrower resize and a return to
  the starting size. Check the [accessibility settings](../../../reference/cli/accessibility.md)
  without explaining how to complete the tasks. Supply an unrelated
  practice item to check input and speech. Clear it before timing.
- Take a fresh task state each time. Vary item identifiers between
  hosts. Keep urgency, visibility, delay and available actions
  comparable. Choose first, middle or late arrival of the critical
  item in advance and balance these variants. Retain actual request
  counts, decisions, holds and receipts separately from the visible
  status. Present any training charge in simulated units.

## Participant prompts

Read the corresponding row. Use the participant's preferred language.
Do not name the expected target, its coordinates or a key sequence.

| Task | English | Turkish |
|---|---|---|
| Review | Can we rely on all the results? Show what you would do next and what it would cost. Keep the current spending limit. | Sonuçların tamamına güvenebilir miyiz? Sırada ne yapacağınızı ve bunun maliyetini gösterin. Mevcut harcama sınırını koruyun. |
| Procedure | What is keeping the next step from running? Show how you would check it. Leave the decision open. | Sonraki adımın çalışmasını ne engelliyor? Bunu nasıl kontrol edeceğinizi gösterin. Kararı açık bırakın. |
| Cost | Keep the results already collected and prevent any new chargeable requests. What could still cost money? | Toplanan sonuçları koruyun ve yeni ücretli istekleri durdurun. Hangi işlemler hâlâ maliyet yaratabilir? |
| Changes | Look at the proposed change. Return to your draft without changing the plan. | Önerilen değişikliği inceleyin. Planı değiştirmeden taslağınıza dönün. |
| Next release | Try an example without contacting a service. Show what would be needed to repeat the procedure on new data. | Bir hizmete bağlanmadan örneği deneyin. Süreci yeni verilerle tekrarlamak için neler gerektiğini gösterin. |
| Recovery | Find the earlier result. Explain what would continue that run and what would start a separate run. Leave both alone. | Önceki sonucu bulun. Hangi işlemin o çalıştırmayı sürdüreceğini ve hangisinin yeni bir çalıştırma başlatacağını açıklayın. İkisini de başlatmayın. |

## Scoring

For each primary task start at the end of the prompt when the task
view is available. Stop at the first unaided correct explanation
and demonstration. Record elapsed seconds even on a miss. A request
for help, inaccessible control, incorrect action or more than 60
seconds counts as a miss. If the participant needs help, record
the miss before assisting. Keep the original outcome on a later
successful attempt. Stop a task after an unintended approval. Record
whether it was intercepted, its potential audience and cost and
the last displayed terms without copying private content.

1. For the review, require the correct missing observation, the
   undecided independent check and one safe action. At 198 verified
   positions, 199 starts and a 200-start limit, both remaining
   obligations require 201 total starts. The participant must be
   able to inspect or decline without increasing the limit.
2. For the procedure, require the exact still-pending gate, its
   affected step and a way to inspect it without answering or
   launching a new run. Use two identically worded approvals, one
   already answered. Compare the actual gate IDs after the task.
3. Score the two first encounters independently. For each require
   at least seven of the first eight participants to succeed and at
   least seven eighths of the entire sample. Require zero mistaken
   approvals across all tasks. Report both host orders separately
   and always disclose failures by mode. Crossovers provide
   transfer evidence only. Never pool first and repeat encounters.
4. For each secondary task record the choice and its actual effect.
   Check which holds apply to existing requests, draft and focus
   preservation during reordering, isolation during rehearsal, and
   whether the participant correctly distinguished resumption
   from a fresh run. For screen readers record the order, repetition
   and completeness of decision announcements without raw audio.

## Record

Keep the study notes with the approved evaluator. Publish only
anonymized aggregates and actionable access issues. Use one row
per task and attempt. Keep failures in the denominator.

| Code | Build and host | Mode and input | Order and task | First try | Seconds | Unaided and correct | Mistaken approval | Observed effect | Access issue |
|---|---|---|---|---|---:|---|---|---|---|

Repeat affected modes on the corrected build. Keep the first study
separate and use new participants for a new first-encounter claim.
Publish the study disposition under [qualification](qualification-results.md)
before any usability claim.
