# DeepSeek Flash on a changing release decision

**2026-12-31 · Phase 2.7 · Experiment only.** [Qualification](qualification-results.md#o--two-installed-drivers-on-flash) · [Workspace](README.md)

## Decision

Keep release evidence and the final gate under host control. A model can
propose a scope for review. It cannot certify that a tool ran, choose
which evidence is current or authorize release. The [Home incident](qualification-results.md#home-receipt-reconciliation)
is separate. This experiment did not resume it, use a production project
or change any shipped setting.

## Workloads

Six [synthetic cases](flash-cases.jsonl) form three pairs of increasing
size. Each pair requires one SHIP and one HOLD. Each case has four
obligations. The original trial reported a separate Python check
of both revisions of all six cases, including all feasible portfolios.
The checker, revision and its output were not retained here. Treat
this as a trial note without independent reproduction evidence. A local
JavaScript implementation used a separate search over dependency-ordered
jobs and evaluated fixed functions. No model-generated code ran.

| Section | Input and grading rule |
|---|---|
| Audit | 45–77 out-of-order service events. For each service retain its highest revision, then the highest sequence within each field. First classify a failed build or test, then missing evidence, then missing approval. Require all ready IDs in ascending order, −1 and the three other counts. |
| Plan | 7, 9 or 11 optional jobs with cost, points, prerequisites, exclusions and a spending ceiling. Maximize points, then minimize cost, then take the lexicographically first ascending ID list. Require the score, cost and list. |
| Code | Compare two JavaScript expressions on 12, 18 or 24 inputs. Test null, zero, short circuiting, precedence and inclusive boundaries. Require the sorted IDs of all changed results. |
| SLO | 27–47 measurements. Use the latest production reading at or before the cutoff, breaking time ties by version. A withdrawn reading leaves a gap. Normalize seconds to milliseconds and enforce strict or inclusive limits. Require sorted violations, −1 and sorted gaps. |

SHIP requires enough ready services and points and no more than the
allowed changed tests and service issues. Count both violations and
gaps. Thresholds were chosen around the known answers. These are fixed
diagnostic cases. The six follow-ups each change one section and flip
the correct decision.

## Procedure

Run on macOS arm64, Node 22.23.1, checkout `ccaae4242`, with the local CLI
provider resolver, OS keychain and official `deepseek-flash` route. Use
Turkish instructions. All sessions are fresh apart from the intentional
second turn. No automatic fallback, real file access by a model, real
approval or external action. Up to four simultaneous model requests.
The roles run on one model. They do not establish independent providers.

- **Solo** uses one AgentSession for all four tasks and the decision.
  **Team** uses WorkflowEngine with four parallel, schema-constrained
  agent nodes, a merge and a local decision. Each specialist gets its
  section only. The team measures task separation, schema guidance and
  local composition together. It has no model coordinator.
- **Tools** gives an AgentSession four read-only in-memory analyzers.
  They compute the same tasks from synthetic data and return labelled
  results. The model must call each once, preserve the arrays and decide.
  On the second turn announce only the change. Require exactly one call
  to the affected tool, three retained sections, the new results and
  the current decision. All four tools remain available. A redundant
  read fails the task even when the answer is right.
- Use explicit reasoning settings `off` and `low`. The output ceilings
  per request are 2,048 and 8,192 tokens for solo and 1,024 and 4,096
  per specialist. Tools allow 1,024 and 2,048 per request with at most
  six requests in the first turn and three in the second. Use 240 s
  per solo or team job and 180 s per tool turn.
- Require the requested JSON object without cleanup. The session driver
  concatenates visible token events over the entire turn. Extra text
  around tool calls can therefore prevent a parse. A missing array
  fails its section. No raw replies or private reasoning retained.
  For an exact result require all arrays, output shape, decision, tool
  obligations, settled usage and deadline. Report latency on turns
  returning a normal stop, using the median and nearest-rank p95.
- Five trials per case and profile were planned. Run the first pair of
  profiles with reasoning off before enabling low effort. Vary case
  order across repeats. Provider caches were shared. The workloads,
  budgets, order and concurrent traffic differ. Times and costs are
  observations. They cannot isolate a causal effect.

## Results

| Profile | Attempts | Right verdict | Wrong SHIP | Exact | Cases exact five times | Median / p95 ms | Priced calls | Microcents |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Solo off | 30 | 15 | 4 | 0 | 0 | 881 / 1,175 | 29 | 447,950 |
| Team off | 30 | 14 | 1 | 0 | 0 | 744.5 / 1,014 | 120 | 662,110 |
| Solo low | 22 | 19 | 0 | 18 | 2 | 21,021 / 26,201 | 20 | 7,331,361 |
| Team low | 30 | 30 | 0 | 27 | 4 | 7,880.5 / 13,400 | 120 | 12,774,397 |
| Tools off, initial | 30 | 6 | 0 | 6 | 0 | 1,374 / 1,765 | 60 | 507,798 |
| Tools off, update | 30 | 3 | 0 | 0 | 0 | 1,828 / 2,750 | 77 | 598,723 |
| Tools low, initial | 30 | 30 | 0 | 29 | 5 | 2,230 / 2,910 | 60 | 887,493 |
| Tools low, update | 30 | 14 | 0 | 0 | 0 | 3,830 / 8,355 | 61 | 1,909,643 |

Use **cases 1–4** for the matched low-effort comparison. Solo had
18 exact results and 19 correct decisions in 20, with one 8,192-token
cutoff. The team had 17 exact results and 20 correct decisions in
20. The median for normally stopped attempts was 21,021 ms for solo
and 6,292.5 ms for the team. All attempts together cost 7,331,361
and 7,645,444 microcents respectively. Only four distinct cases are
matched. One extra exact answer cannot establish superiority.

### Where a correct decision concealed an error

- Team low correctly solved all 30 constrained plans and all 30 code
  comparisons. In case 3 it once counted a waiting approval as missing
  evidence. The ready IDs still matched.
- In case 1 the latest eligible service 3 observation is 2.25 s.
  The limit is **strictly below 2,250 ms**. Two of five team trials
  omitted this violation. Three trials retained it. The original
  gate allowed five issues and there were four. Regrading the saved
  arrays offline with a hypothetical limit of three produces two
  false SHIP decisions in five. That tighter gate was not a live trial.
- Every update should reverse the original decision. In the low-effort
  tool runs all 27 identifiable follow-up verdicts were HOLD. In 25
  turns all four arrays were correct, yet 11 of those verdicts
  contradicted the arrays. Only two turns called just the correct
  tool once. Neither returned the complete answer. There were 107
  follow-up reads against 30 requested. Full tool use here measures
  how a model handles available authority. Production should restrict
  applicable actions and use a local check on current readings.
- Both tool profiles scored zero fully correct updates. With reasoning
  off, 23 initial and 24 revised answers failed the format check
  after a normal stop. One further update ended in an error. With
  low effort three normally stopped updates failed the format check
  and two others hit the 2,048-token limit. A strict turn parser and
  the model's behavior are confounded here.

### Separate routing diagnostic

The tool results prompted one narrower follow-up. Give a fresh session
only a Turkish change notice and the four section descriptions. Ask it
to return just the impacted sections in ascending order. No earlier
conversation, tools or release decision. Each [ticket](flash-scope.jsonl)
has five repetitions. Labels 1–4 refer to audit, plan, code and SLO,
respectively. An empty array means unchanged. A lone zero means ask for
clarification. The first six tickets repeat the tool follow-ups. The
rest cover two simultaneous changes, unchanged details, a withdrawn
proposal and ambiguous wording. Use one request, 60 seconds and at most
192 output tokens for off or 1,024 for low.

| Effort | Exact scopes | All five | Median / p95 ms | Microcents |
|---|---:|---:|---:|---:|
| Off | 49/60 | 8/12 | 528.5 / 814 | 209,219 |
| Low | 60/60 | 12/12 | 1,195.5 / 1,801 | 943,139 |

Only after exact agreement with the answer key did the harness apply
the selected local analyzers and compare the decision and arrays with a
full recomputation. It checked 40 off and 50 low results, including
no-change cases. A request to clarify did no work. This is a diagnostic
with known labels and an external grader. It gives no authority to
automate routing. In particular, ticket 7 required both planning and
approval checks. Off missed the exact set five times.

The agreement flags are harness observations. The offline scorer below
counts them. To check the local results independently, use the update
of the matching case for tickets 1–6. For tickets 7–10 apply the
following changes to the original case. Two independent calculations
matched these expected arrays after the study. Retain every other
array and the original gate. All four revised decisions are HOLD.
Tickets 11 and 12 require clarification and have no revised result.

| Ticket | Base case and input changes | Expected results for selected sections |
|---|---|---|
| 7 | Case 1. Set plan budget to 7. Append audit rows `[2,10,99,"A",0]` and `[3,10,99,"A",0]`. | Audit `[5,-1,1,3,1]`, plan `[23,5,1,3]` |
| 8 | Case 2. Set SLO cutoff to 8 and replace test 12 with `[12,null,0,1,false]`. | Code `[5,10]`, SLO `[1,2,6,-1,4,5]`. Both inputs changed even though both results stayed the same. |
| 9 | Case 3. Make every SLO limit strict. | SLO `[1,3,4,7,-1,5,6,8]` |
| 10 | Case 4. No input changes. | Reuse all four arrays. |

### Interruptions and accounting

Keep three unresolved attempts in the denominator and reserve USD 0.012
for each. In solo off case 2 trial 1, a reservation check rejected an
in-flight sibling and the temporary runner exited. Account for the
uncertain send and track concurrent reservations separately thereafter.
Solo low case 5 trial 1 returned an error without a usable charge and
the runner exited before its case 6 sibling could report. The source of
that error is unknown. Keep both reservations and omit the eight further
solo low trials on those two cases. Preserve the original denominators
of 30 for planning and six for the five-success count. The two
unconfirmed solo low attempts and eight absent trials earn no passes.
After the interruption, await sibling settlement before ending a batch.
No resubmission of an uncertain attempt.

All profiles together recorded **667 priced calls** with 181,074
uncached input tokens, 416,316 cached input tokens and 390,515 output
tokens. The sum of local receipts was **USD 0.26271833**. Including
the three full reservations gives **USD 0.29871833**. This covers
only this study. External billing is unconfirmed.

The routing trials account for 26,142 uncached input, 14,848 cached
input and 12,597 output tokens. Each saved routing trial contains
the reported labels, elapsed ms, microcents, full-recomputation
agreement flag and those three token counts in order. No work was
applied when the labels missed the key or required clarification.
At the local rates of 15, 0.3 and 60 microcents per token, allow
half a microcent per call for rounding. Sum the priced receipts.

## Offline check

The [trial rows](flash-results.jsonl) retain bounded numeric fields and
grades, with no credentials, raw conversation or reasoning. Cases and
trial numbers start at one. Each step lists the three token counts in
the order above. `shape` records the driver's output and delimiter check.
The four bits of `exact` follow the section order. `derived` is a local
decision from the reported arrays. Timing in ms includes the model turn
and, for teams, workflow setup and execution. Unknown calls carry zero
**recorded** cost, independent of reservations.

From this directory run the following with Node 22. It checks saved
observations against the recorded answer keys. The output per profile
and zero-based turn lists attempts, correct verdicts, erroneous SHIP
verdicts, exact outcomes, cases passing five times, median and p95 ms,
priced calls and microcents. The two routing rows report correct scopes
and microcents. The final line combines all receipts and reservations.
This does not regenerate model behavior.

```js
import { readFileSync } from 'node:fs'
import { strict as check } from 'node:assert'
import { isDeepStrictEqual as same } from 'node:util'
const load = key => readFileSync('flash-'+key+'.jsonl','utf8').trim().split('\n').map(line => JSON.parse(line))
const cases = load('cases')
const tasks = ['audit','plan','code','slo']
const rows = load('results')
const ids = new Set()
const groups = new Map()
const modes = ['solo-off','solo-low','team-off','team-low','tools-off','tools-low']
let calls = 0, amount = 0, held = 0
const total = [0,0,0]
function bill(n,c,tokens) {
  const [input,cached,output] = tokens
  check(Math.abs(10*c-(150*input+3*cached+600*output))<=5*n)
  calls += n
  amount += c
  tokens.forEach((v,i) => { total[i] += v })
}
check.equal(cases.length,6)
const unknown = new Set(['solo-off/2/1','solo-low/5/1','solo-low/6/1'])
for (const row of rows) {
  const {mode,run,steps} = row
  const item = cases[row.case-1]
  const id = [mode,row.case,run].join('/')
  check(item.case === row.case && run >= 1 && run <= 5 && !ids.has(id))
  ids.add(id)
  const tools = mode.startsWith('tools-')
  check(modes.includes(mode) && steps.length === (tools ? 2 : 1))
  for (const [i,s] of steps.entries()) {
    check.equal(s.state==='unknown',unknown.has(id))
    if (s.state==='unknown') held += 1200000
    bill(s.calls,s.cost,s.tokens)
    const expected = (i ? item.update : item).expected
    const fields = tasks.map((t,j) => Number(same(expected[t],s.evidence[j]))).join('')
    check.equal(s.exact,fields)
    const [a,p,c,m] = s.evidence
    const [ready,score,tests,risk] = item.gate
    if (a?.includes(-1) && p?.length && c && m?.includes(-1)) {
      const ship = a.indexOf(-1)>=ready && p[0]>=score && c.length<=tests && m.length-1<=risk
      check.equal(s.derived,ship ? 'SHIP' : 'HOLD')
    } else check.equal(s.derived,null)
    const order = i ? [item.update.section] : tasks
    const chosen = !tools || same([...s.visits].sort(),[...order].sort())
    const decision = expected.verdict === s.decision
    const pass = s.state==='stop' && s.ms<=(tools?180000:240000) && chosen && decision && s.shape && fields==='1111'
    const key = mode+'/'+i
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key).push({...s,pass,decision,n:row.case,wrongShip:!decision && s.decision==='SHIP'})
  }
}
for (const mode of modes) for (const item of cases) for (let i=1; i<=5; i++) {
  const omitted = mode==='solo-low' && item.case>=5 && i>1
  check.equal(ids.has([mode,item.case,i].join('/')),!omitted)
}
for (const [key,group] of groups) {
  const sum = k => group.reduce((v,r) => v+Number(r[k]),0)
  const times = group.filter(x => x.state==='stop').map(x=>x.ms).sort((a,b)=>a-b)
  const n = times.length
  const median = (times[Math.floor(n/2)] + times[Math.ceil(n/2)-1])/2
  const five = cases.filter(c => group.filter(r=>r.n===c.case && r.pass).length===5).length
  console.log(key,group.length,sum('decision'),sum('wrongShip'),sum('pass'),five,median,times[Math.ceil(.95*n)-1],sum('calls'),sum('cost'))
}
const tickets = load('scope')
check.equal(tickets.length,24)
for (const mode of ['scope-off','scope-low']) {
let success = 0, cost = 0
const seen = new Set()
for (const {id,expected,trials} of tickets.filter(t=>t.profile===mode)) {
  check(!seen.has(id) && Number.isInteger(id) && id>=1 && id<=12)
  seen.add(id)
  check.equal(trials.length,5)
  for (const [decision,ms,c,refreshed,tokens] of trials) {
    bill(1,c,tokens)
    cost += c
    if (same(decision,expected) && ms<=60000 && (expected[0]===0 || refreshed)) success++
  }
}
check.equal(seen.size,12)
console.log(mode,success,cost)
}
console.log('Receipts, tokens, microcents, including holds',calls,total,amount,amount+held)
```
