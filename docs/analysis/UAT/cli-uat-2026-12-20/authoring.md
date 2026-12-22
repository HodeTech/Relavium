# C16 conversational authoring trials

- **Candidate** `fb1663642116f873aeeecfacd8d7caa7ee9f5b2f` on macOS 27.0.1 arm64 with Node 22.23.1. Run on 2026-12-20.
- **Scope** Supplemental evidence for [C16](cases.md) in [the conversation ledger](conversation.md). The [authoring contract](../../../reference/cli/chat-session.md#create-and-describe-an-artifact) separates draft, text sample, private retention, library, project save and launch. [Library scope](../../../reference/cli/chat-session.md#template-library) and [artifact custody](../../../reference/cli/artifact-custody.md) define what each action retains.
- **Method** The built CLI ran by absolute path in disposable homes and projects. A dedicated 110×32 tmux terminal exercised the ordinary interactive process. Each launch used `node --import <isolated-home-and-keyring> --import <offline-responses> <repo>/apps/cli/dist/index.js` with a fresh environment. OS home lookup and the empty keyring stayed isolated. A synthetic OpenAI environment value enabled the packaged official model route. The second preload blocked sockets and DNS and intercepted OpenAI requests in memory. It recorded request bodies, returned scripted Chat Completions responses and reported 8 input and 2 output tokens per response. There was no external provider contact or real key. Quality and actual billing are outside this check.

**Result** C16 failed on the [offline validation warning](#offline-validation-finding) and [standalone exit](#standalone-exit-finding). Core review, consent, storage, and reference controls succeeded. See also the [collision recovery advice](#collision-recovery-advice).

## Private draft and text sample

Run `init` then `chat --provider openai --model gpt-5.4-mini` in Ask. Return a mapping with `id`, `provider`, `model`, `system_prompt` and `tools: []` for a valid agent. Track the intercepted requests in order.

| Step | Observed result |
|---|---|
| 1 | “Create an agent that summarizes short articles.” produced `sage-demo` with one isolated request. A second ordinary creation request made no call and offered review or explicit replacement. |
| 2 | “Replace draft: Create an agent for breaking news.” received an invalid scalar twice. Requests 2 and 3 were the only attempts. The correction identified the mapping error without the scalar marker. “review draft” still showed the original validated definition. |
| 3 | An explicit replacement for numbered summaries produced `sage-revised` on request 4. Its instruction was “Offer numbered summaries. MARK-B”. No tools were requested. |
| 4 | `test draft: SAMPLE-UAT Deneme 🌿 42` showed guidance and sample on two pages. Early Ctrl+Y and Escape after reading both pages left the count at four. Repeating, proceeding to confirmation and pressing Ctrl+Y once when armed produced request 5 and a separate single-page result with 8 input and 2 output tokens. |
| 5 | The sample request held only the host system guide and a user JSON object with the exact revised instruction and supplied sample. No tools, fallback or repository input. No project YAML or workflow run existed. A separate confirmation kept one personal definition. Its stored content excluded sample and output markers. |
| 6 | An ordinary “What is next?” produced request 6. Neither instruction marker, the initial description, sample nor result appeared in that request. SQLite held two session messages with the ordinary prompt and no sample, result or revised guidance. Runs and session activity were empty. |

In a separate chat, Shift+Tab selected Plan. A generated private agent remained inspectable, and no sample or durable-keep action was offered. An explicit `test draft:` request displayed “Sample test unavailable” and retained the count of one generation request. A subsequent scripted workflow request arrived while that notice still had focus and is excluded.

## Reference boundary

In a second disposable project, `init` was followed by 65 distinct tool-free files named `.relavium/agents/ref-agent-N.agent.yaml`. Each used the selected model and its own numbered guidance. Two files under `.relavium/workflows/` contained 64 and 65 relative agent references respectively, using `$ref: ../agents/ref-agent-N.agent.yaml`. The three-node input, agent and output chain selected the last agent in each list. This checks the [64-reference rule](../../../../apps/cli/src/workflows/catalog.ts#L1248) at the built run boundary.

- `run ./.relavium/workflows/refs64.relavium.yaml --json` exited 0 after 13 events. Exactly one model request contained “Specialist REF-64”. The final output was `REF64-ANSWER`.
- `run ./.relavium/workflows/refs65.relavium.yaml --json` exited 2 with empty stdout and `invalid_invocation` identifying the maximum of 64. No additional provider request. `list --runs --json` contained only the first completed workflow.

## Library and project boundaries

On the same operator profile inspect `/library` and use the displayed source choices. None of the following browsing or retention operations sent a model request.

| Source | Observations |
|---|---|
| Bundled | The two pages exposed all five agent and two workflow starters. PR description reviewer displayed the selected model. Loading Parallel plan review in a second project produced a validated private preview of 21 pages with one model route, no tools, no project file and no run. |
| Personal | In the originating chat the sample's explicitly retained agent opened with its stored model, a separate copy-with-current-model action and a discard choice. Home reopened the exact model for inspection and directed sample testing back to chat. Another chat in the second project listed the same personal record. |
| Temporary | After the separate **Keep privately** confirmation, the originating chat listed the session's kept agent under Temporary. The second chat reported no kept definitions. This choice was absent from Home's library source picker. |
| Project | The library directed the operator to `/workflows` and Home's `/agents`. The original project listed its saved files. The second initialized project under the same home listed no workflows or agents. |

## Long review and project agent

1. In the original chat, “Replace draft: Create a workflow for checking supplied notes.” produced private workflow `notes-demo` on request 7. The four-page YAML review showed all three nodes and no project save or launch action.
2. “Replace draft: Create a project agent for summarizing rows.” produced `project-helper` on request 8. The fixture used a 70-line numbered instruction. Open `review draft`, select **Inspect YAML** and advance through all 16 pages, including the final empty line. The 70 unique numbered instructions were visible.
3. Select **Save to project** and press Ctrl+N on the armed confirmation. `list --agents --json` and `list --runs --json` returned 0 with empty output. The project contained no YAML. No new model request occurred.
4. Reopen `review draft`, select the same save action and press Ctrl+Y after arming. The sole file `.relavium/agents/project-helper.agent.yaml` matched all 3,006 bytes reconstructed from the preview lines. The catalog marked it valid. The run list was still empty.
5. In the same project start Home without arguments. `/agents` displayed one ready agent. Enter showed the model, tool-free grant and instruction prefix. Pressing `c` opened a new chat with no call until “Process row 70 now.” The first request from this agent contained all 70 instruction markers and zero tools. Its scripted answer appeared once. `chat list --json` identified `project-helper` independently of the original chat.
6. An independent clean chat exercised the [model save restriction](../../../reference/cli/chat-session.md#delegated-work-in-chat). The request exposed 25 tools without `save_agent`. Returning one scripted tool call to `save_agent` with an ungranted specialist identifier and project destination gave visible `tool_denied`, no follow-up send, no project YAML, no personal copy and no run. This checks rejection at the built-in agent grant boundary. It does not claim to have reached the separate engine gate.

## Saved workflows

Requests 9 and 10 returned deterministic input → transform → output definitions. They received none of the earlier ordinary exchange or sample markers. The project-agent launch described above followed these two requests.

- For request 9, “Create a project workflow that processes supplied notes.” produced `saved-notes`. **Rename draft** changed the reviewed ID and name to `saved-notes-revised` and “Saved Notes Revised”. The four-page YAML review included the expected transform. The destination was too long for the summary. Save was unavailable until **Review destination to save** showed the full paths. An earlier Ctrl+Y wrote nothing.
- Saving with an armed Ctrl+Y produced one valid workflow with `lastRun=null`. The selected default was **Close**. Choosing **Run workflow** opened a separate confirmation. Ctrl+N gave “Run cancelled.” and the durable run list stayed empty. `/workflows` listed the project workflow and agent.
- For request 10, “Create a project workflow for identifying our first user.” produced `first-run`. Separate confirmations saved and launched it. The completed standalone result displayed `FIRST-RUN-PROJECT`. The sole run listed was completed. Neither workflow executed as part of the generation or save.
- In the next Home process, choosing **Saved Notes Revised** from `/run` and confirming it independently created the second completed run. `logs <id> --json` returned the corresponding `SAVED-ONLY-REVIEW` and `FIRST-RUN-PROJECT` outputs. Both deterministic launches made zero additional model calls.

## Offline validation finding

**F09 · Medium · CLI authoring.** Users pasting malformed or unsupported definitions get an infrastructure warning about paid operations. In a freshly initialized project start chat, open `/author`, choose **Validate YAML for review**, choose **Workflow**, type `{` and press Enter. The popup reports “Cannot save or prepare the draft.” followed by “An unexpected CLI failure occurred. Inspect existing work before repeating paid or effectful operations.” The user cannot identify the rejected field or how to correct the input.

Five negative controls gave this warning in the isolated chat. They were a missing-nodes workflow, an unmatched brace, an unsupported schema version, an agent missing its instructions and a private agent with a read-file tool. The missing-nodes case repeated in the longer chat. A valid 294-character single-line workflow and a valid explicit tool-free agent both reached private YAML review. All validation actions added zero calls, files or runs.

The [paste flow](../../../../apps/cli/src/authoring/flow.ts#L384) reaches [reviewed-draft validation](../../../../packages/authoring/src/reviewed-draft.ts#L15). The [popup catch](../../../../apps/cli/src/authoring/flow.ts#L1905) passes exceptions to [the general failure mapper](../../../../apps/cli/src/process/errors.ts#L114). Retest all five cases with a safe syntax, definition or policy category and actionable correction, retaining the existing zero-send, zero-write behavior. Confirm both Home and standalone chat. An unexpected infrastructure error still needs its own message.

## Standalone exit finding

**F10 · High · Standalone chat lifecycle.** A routine close after one generated draft returns an undocumented shell status of **13** and loses the exit summary. With a preceding ordinary turn, the required resume instruction is also missing. A draft alone does not require that instruction. The [exit contract](../../../reference/cli/commands.md#exit-codes) specifies **4** for a normal interactive chat end. The issue does not require publication, execution, a model switch or a pre-existing conversation.

### Minimal reproduction

1. With the controlled environment above, initialize a new project and open `chat --provider openai --model gpt-5.4-mini`.
2. Submit “Create an agent that summarizes short articles.” Return this valid mapping as the single assistant text of the isolated draft request.

   ```json
   {"id":"sage-demo","provider":"openai","model":"gpt-5.4-mini","system_prompt":"Offer concise summaries. MARK-A","tools":[]}
   ```

3. Wait for “Agent draft ready” and the idle composer. Type `/exit`. Repeat from a new home using Ctrl+C twice, 270 ms apart. Capture the process result in the parent shell using `ec=$?` immediately after the Node process. In both trials the shell recorded 13 with no summary. The stored session was ended, with zero ordinary messages and no run.

### Controlled comparisons

Each row below used independent homes. The table covers five controls and nine affected trials. Earlier exploratory and longer-session repeats are excluded.

| Action before ending chat | Exit methods | Observed |
|---|---|---|
| No conversation, idle 15 seconds, or browse the library and idle 12 seconds | `/exit` | 4 in both controls |
| One ordinary text exchange | `/exit` or Ctrl+C twice after 15 seconds idle | 4 in both controls, with the resume command |
| Validate the same agent locally without generation | `/exit` | 4, zero model requests |
| Generate a valid private agent | `/exit` or Ctrl+C twice | 13 in both trials |
| Receive two invalid generation responses, or generate a valid agent and complete one subsequent ordinary exchange | `/exit` | 13 in both trials |
| Complete an ordinary exchange, request a project workflow, then close its draft or save and close | Ctrl+C twice on the draft path, `/exit` on the saved path | 13 in both trials |
| Complete an ordinary exchange, prepare and save a project workflow, decline launch | `/exit` | 13, zero runs |
| Complete an ordinary exchange, prepare and save a project workflow, confirm launch and close its completed output | `/exit` or Ctrl+C twice | 13 in both trials, one completed run each |

### Recovery and closure

For both completed launches and the declined launch, `chat list --json` preserved the ended session and title. A read-only SQLite check after close, with no WAL present, showed two original messages. `PRAGMA integrity_check` returned `ok` and `PRAGMA foreign_key_check` returned zero rows. `list --runs --json` and `logs <id> --json` showed the two original completed outputs of `START-MARK`, one per confirmed launch. The declined launch left the run list empty.

In all three profiles, `chat resume <id>` restored the previous question and answer. A new request included both markers and the new question, with no workflow output marker. Subsequent `/exit` returned 4 and the correct summary and resume instruction. The session ID stayed the same, four stored messages contained both exchange pairs, both SQLite checks still passed and run counts were unchanged. These observations show a lost exit summary and incorrect status. No session-message or workflow-result loss was observed. Unsaved in-memory drafts are a separate lifetime.

The reproduction narrows the trigger to generation in these cases. It does not identify a root cause. Retest the [native entry point](../../../../apps/cli/src/index.ts#L46) and [chat driver](../../../../apps/cli/src/commands/chat.ts) through both exit methods after successful and rejected generation, with and without a saved run. Require 4, restored terminal, summary and where applicable a usable resume instruction. Verify no duplicate call, lost history or repeated launch.

### Model route and response timing

Six additional fresh profiles used the same individual creation request, agent ID and system prompt, with the generated definition set to the active route. Each received one successful non-streaming completion followed by `/exit`. The OpenAI-compatible case used a synthetic Chat Completions reply. The Anthropic case used a synthetic Messages reply. Timings describe response delay inside the offline preload.

| Selected model | Immediate | 385 ms delay | 1,500 ms delay |
|---|---:|---:|---:|
| `openai/gpt-5.4-mini` | 13 | 13 | 13 |
| `anthropic/claude-sonnet-4-6` | 4 | 4 | 4 |

This confirms the mismatch across the tested OpenAI delays. The Anthropic control restored the normal summary in all three trials. The comparison does not identify which integration or cleanup step differs.

## Collision recovery advice

**Low · CLI conversational authoring.** A user returning from an agent name conflict receives advice for a command-line option unavailable in the current popup.

1. In a fresh project submit “Create a project agent that summarizes short articles.” with the `sage-demo` mapping above. Open `review draft`, select **Save to project** and wait for **Save draft** to arm.
2. While the confirmation is visible, have another writer place a valid agent with the same ID and a distinct instruction at `.relavium/agents/sage-demo.agent.yaml`. Press Ctrl+Y.
3. The popup says “agent 'sage-demo' already exists in this project — pass --force to overwrite.” The occupied file remained byte-for-byte unchanged. The draft was retained. Reopening showed Inspect YAML, Rename draft, Inspect details and Keep draft and close. The Save action was absent.

The collision protection worked. The recovery advice does not apply to this flow. In the built CLI, `chat --help` omitted the flag and `chat --force --json` exited 2 with `invalid_invocation` and no request. `create --help` and `import --help` offered the flag for replacing an existing project entry with the same ID. `export --help` offered it for replacing the destination file. The [project draft check](../../../../apps/cli/src/authoring/draft.ts#L268) uses `force: false` while the [shared conflict diagnostic](../../../../apps/cli/src/authoring/authoring.ts#L508) suggests the shell flag. Keep no-overwrite behavior and direct the operator to **Rename draft**. In an independent repeat, **Rename draft** to “Sage Fresh” restored **Save to project**. After a new confirmation, `list --agents --json` showed both `sage-demo` and `sage-fresh` as valid. The original bytes were unchanged. Retest with corrected guidance and preserve this recovery path.
