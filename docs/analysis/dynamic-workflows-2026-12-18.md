# Dynamic workflow investigation · Savant catalog qualification

**Evidence date** · 2026-12-18 · Recorded in `9078c26c1` and separated
from the [original investigation](dynamic-workflows-2026-12-17.md)
on 2026-12-20.

The phrase “None is unsupported” in the
[controlled checks](dynamic-workflows-2026-12-17.md#controlled-checks-and-limits-of-inference)
refers to the literal effort value `none`. The investigation recorded that
the provider rejects that value.

The [output allowance analysis](dynamic-workflows-2026-12-17.md#p0--a-small-output-allowance-can-exhaust-itself-in-reasoning)
compared the packaged proposal at `d9fac70d` with Catalog `9237056`.
Catalog `dbd31df` records a shared upper bound of 4,000,000 tokens for
input and output and documents automatic caching. Its curation evidence
is dated 2026-12-17. Neither snapshot supplies a recommended output
setting. A shared maximum leaves less room for the answer when input
is present. The later snapshot cannot establish a historical request's
actual limit, charge or cause of failure.
