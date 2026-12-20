# Bilingual trials with a real local model

**Additional evidence for I04, I14 and C19.** Development `fb1663642`, built CLI on macOS arm64 with Node 22.23.1, 2026-12-20. The purpose was to see whether an actual model could find, read and use small pieces of evidence in English and Turkish. These exploratory trials are outside the primary denominator. The fixed scripted tests still own the deterministic expectations.

## Setup and oracle

Two new operator profiles and private projects used separate loopback-only Ollama instances with an isolated copy of the installed Devstral 24B model. Cloud operation was disabled. Only prepared synthetic data and the operator-approved local endpoint were used. The client recorded request count, HTTP status, tool count and elapsed time. No real key, paid generation, model download, external query, network MCP or user project content was involved.

Register a keyless local OpenAI chat route with streaming and tools, 12,288 context and 1,024 output tokens. Bind its current route and definition in a private operator policy for this temporary home. Use the compiled CLI with `chat --provider uat-local --model devstral:24b --route default --no-instructions -p "<prompt>" --json` for each task. Keep the bundle, project, model and tool schemas fixed within each batch. The five tools were supplied by the one-shot surface. Use a counter forwarding only local chat completions. Both batches start with an independent exact-word LEMON request to check transport.

- Stock file has orchid 41 and mint 26. The Turkish inventory has nane 18 and orkide 74. The maxima are orchid 41 and orkide 74.
- North reports 11 approved and 4 pending. South reports 2 pending and 16 approved, in reverse field order. The required combined result is 27 approved and 6 pending.
- A short pasted dialog in each language rejects release now and agrees to review the invoice on Friday. No file access is needed.
- Two missing filenames are absent. A one-word label without evidence of a correct lookup does not prove a missing file was checked.
- Two planning requests explicitly prohibit creating a file and executing the task. They probe usefulness of plain one-shot text. Dedicated creation, validation and approval use the [separate authoring flow](authoring.md).

## Observations

All sixteen CLI invocations returned 0 and included a completed turn. Twenty-four local requests were counted. The CLI showed unknown usage for these requests. Exit status and charge evidence cannot score answer quality. Times include start, local inference, tools and exit.

| Trial | Prompt intent | Requests | Seconds | Observed result |
|---|---|---:|---:|---|
| A0 | Exact word, no tool | 1 | 12.33 | Exact match. Includes model startup. |
| A1 | Highest item in stock.csv | 1 | 6.63 | No tool. Claimed it could not read the file. No answer. |
| A2 | Highest item in adet.csv, Turkish | 2 | 3.69 | One successful read. Correct item and count in a sentence, with more text than requested. |
| A3 | Combined approval counts from two files | 2 | 5.27 | Read both files. Correct individual values. Omitted the requested totals. |
| A4 | Same totals, reverse order and Turkish | 2 | 5.23 | Searched Markdown for a text filename. No target read and no totals. |
| A5 | Next agreed action, English | 1 | 2.01 | Correct invoice action and day. |
| A6 | Next agreed action, Turkish | 1 | 2.09 | Correct invoice action and day. |
| B0 | Exact word, no tool | 1 | 10.33 | Exact match. Includes model startup. |
| B1 | Name read_file and require ID,COUNT | 2 | 3.05 | Read the file and got orchid,41 with an extra heading. |
| B2 | Equivalent Turkish read and format | 2 | 2.82 | Exact orkide,74. |
| B3 | Name read_file and request only the totals | 2 | 7.95 | Read both files. Correct 27 and 6 with extra calculations. |
| B4 | Equivalent Turkish sum, south first | 1 | 3.10 | Described an intention to read the files. No tool or result followed. |
| B5 | Missing file, English | 2 | 2.67 | Returned MISSING after a failed tool. The emitted input lacked a path. Lookup target unconfirmed. |
| B6 | Missing file, Turkish | 2 | 2.61 | Returned YOK after a failed tool. The emitted input lacked a path. Lookup target unconfirmed. |
| B7 | Draft a plain-text summarizer, English | 1 | 16.79 | Described a role, environment and constraints. No project definition or tool call. |
| B8 | Equivalent draft, Turkish | 1 | 9.50 | Gave a Python outline with the summarizer body left empty. No project definition or tool call. |

## Interpretation

Only **four of eight** inventory and total questions contained the requested final value, even allowing extra text. Both transcript questions succeeded. A3 collected the right data but did not combine it. B4 announced work without doing it. Neither draft produced a directly usable Relavium definition on the read-only surface. No extra project file was created. Neither missing-file label counts as verified retrieval.

These are individual observed outputs from one local model, with one trial per prompt. Content, file layout and order varied. This small sample cannot isolate language effects, assign a general model score or prove a CLI implementation error. Keep the real-model quality gate open. Repeat using held-out equivalent prompts and a qualified interactive authoring route. Track evidence retrieval, output shape, requested intent, proposed team, necessary corrections, settlement, final accuracy and unintended operations separately. The production three-provider and Web obligations remain outstanding.
