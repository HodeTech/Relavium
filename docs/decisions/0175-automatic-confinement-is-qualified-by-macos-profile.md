# ADR-0175: Automatic confinement is qualified by macOS profile

- **Status**: Accepted
- **Date**: 2026-12-03
- **Amends**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md) platform qualification and [ADR-0168](0168-mvp-5-closes-confinement-with-platforms-unavailable.md) activation after Unit 8
- **Related**: [Unit 8 platform matrix](../roadmap/phases/mvp-5/unit-8-os-confinement.md#31-phase-0--the-spike), [activation evidence](../roadmap/phases/mvp-5/implementation-log.md#hosted-macos-platform-checkpoint)

> Amended 2026-12-21 by [ADR-0265](0265-check-node-setup-by-host-capability.md) for opt-in current-project Node tests and their Git read path.

## Context

Unit 8 starts with an empty production qualification list. The acceptance
plan evaluates every mandatory leg of a platform family before enabling it.
The macOS candidate already identifies an exact architecture, kernel
release, and Apple OS build. The hosted results differ across those
profiles, including on repeated diagnostics for the same OS build.

The first two exact warm comparisons recorded 24.69 and 27.55 ms at p95
on macOS 15 ARM64. The second Intel run recorded 60.33 ms warm added
overhead and returned the correct nested diagnosis in 123.33 ms, outside
the G3 and G5 limits. The second macOS 26 ARM64 run recorded 37.90 ms
warm added overhead, in the conditional band. The workload and containment
qualification remains open. The next hosted sample recorded 31.83 ms on
macOS 15 ARM64 and 41.88 ms on macOS 26 ARM64. Intel returned the nested
diagnosis in 55.03 ms and measured 28.68 ms warm overhead in that run.
The local ARM64 candidate recorded 8.52–8.91 ms across three warm runs.
[Hosted run 46990633178](https://github.com/HodeTech/Relavium/actions/runs/46990633178) · [Hosted run 46993619079](https://github.com/HodeTech/Relavium/actions/runs/46993619079) · [Hosted run 46996144988](https://github.com/HodeTech/Relavium/actions/runs/46996144988)

The latest hosted run matched 19 of 20 workloads on each macOS profile.
Its warm p95 additions were 29.82 ms on macOS 15 ARM64, 38.14 ms on
macOS 26 ARM64, and 49.55 ms on Intel. Intel returned the correct
nested diagnosis in 136.67 ms and failed the G5 deadline again.
[Hosted run 46997785372](https://github.com/HodeTech/Relavium/actions/runs/46997785372)

## Decision

**Evaluate and activate macOS Seatbelt profiles independently.** An
eligible profile names the exact architecture, Darwin kernel release, and
Apple OS build exercised by its evidence. The production provider still
checks all three fields and runs its self-test before admitting confined
commands. Each profile earns its own entry in the existing qualification
list.

Apply all applicable E1–E13 and G1–G6 requirements to each profile before
enabling it. Mandatory containment cases require valid direct controls
and passing confined results. Record unavailable outcomes and known gaps
separately. Repeat the complete applicable evidence three times on the
same integrated commit and profile. Use a real maintainer machine for a
profile without a matching hosted image. Keep the existing performance
bands and record a maintainer ruling for a conditional G3 outcome.

Start with the macOS ARM64 candidates whose measured performance is
within the standard band. The current Intel and macOS 26 results remain
evidence to resolve before qualification of those profiles. A newly
released macOS build receives its own tested entry. The provider uses the
ordinary approval path on a profile with qualification pending, a
nonmatching identity, or a failed self-test.

The change applies to the macOS qualification decision. Linux retains
its separate platform acceptance and verified publication requirements.
The command disposition, operator preference, per-attempt approval and
disclosure contracts continue to come from ADR-0156 and its accepted
amendments.

## Consequences

### Positive

- A macOS profile with complete evidence can activate even when another
  architecture or OS build needs further work.
- Exact identities tie the production activation to the documented
  containment and performance evidence.

### Negative

- macOS updates can return a user to the ordinary approval flow pending
  qualification of the new build.
- Maintainers track evidence and performance rulings for each enabled
  profile and repeat qualification when its identity changes.

> Amended 2026-12-04 by [ADR-0183](0183-macos-command-qualification-requires-complete-workload-custody.md). A separately qualified, initially disabled option may cover only explicitly in-process Node tests on the matching managed macOS checkout. The general qualification keeps its original acceptance criteria.
