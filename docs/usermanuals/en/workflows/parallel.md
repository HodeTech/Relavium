# Parallel steps and branching

Use parallel paths for independent work over the same inputs. To see how merging works without a model, calculate a regular and discounted price. Save this file as `compare.relavium.yaml`.

## Split and merge

```yaml
schema_version: '1.0'
workflow:
  id: compare
  name: Compare prices
  inputs:
    - { name: price, type: number }
  nodes:
    - { id: start, type: input }
    - { id: split, type: parallel, parallel_of: [regular, sale] }
    - { id: regular, type: transform, transform: '({ regular: inputs.price })' }
    - { id: sale, type: transform, transform: '({ sale: inputs.price * 0.8 })' }
    - { id: both, type: merge, merge_strategy: object_merge }
    - { id: result, type: output }
  edges:
    - { from: start, to: split }
    - { from: regular, to: both }
    - { from: sale, to: both }
    - { from: both, to: result }
```

The split declares its branches in `parallel_of`. Each transform returns a different key. The two edges into `both` join the results. A transform is an expression. Write `inputs.price` there directly. Double braces are for template fields.

## Test the result

On Home import `./compare.relavium.yaml` with `/import`. In `/run` select **Compare prices**, enter `50` for `price` and start with Ctrl+Y. For repeat tests edit the copy in the project catalog.

Look for `regular` equal to 50 and `sale` equal to 40 in the result. Change the multiplier to `0.9`. The same input should now produce 45 for the sale. A merge using `first` selects the first declared branch, independent of completion order.

## When only one path should run

Use a `condition` to apply a discount only to prices of 50 or more. Save this definition as `pricing.relavium.yaml`. The expression returns a boolean, so the matching `when` value is an unquoted `true`. If nothing matches, the `default` branch runs.

```yaml
schema_version: '1.0'
workflow:
  id: pricing
  name: Apply discount
  inputs:
    - { name: price, type: number }
  nodes:
    - { id: start, type: input }
    - id: check
      type: condition
      expression: 'inputs.price >= 50'
      branches:
        - { when: true, target_node: discount }
      default: regular
    - { id: discount, type: transform, transform: '({ due: inputs.price * 0.8 })' }
    - { id: regular, type: transform, transform: '({ due: inputs.price })' }
    - { id: result, type: output }
  edges:
    - { from: start, to: check }
    - { from: discount, to: result }
    - { from: regular, to: result }
```

On Home add `./pricing.relavium.yaml` with `/import`. In `/run` select **Apply discount**. Enter `49` for `price`, then repeat the run with `50`. Open `/workflows` and press `h` for history. Compare `due` in the two `result` nodes. The first run skips the discount and returns `49`. The second skips the regular price and returns `40`.

If multiple agents replace the transforms, consider concurrent provider calls, cost limits and retry behavior. See [node types](../../../reference/shared-core/node-types.md) and [workflow syntax](../../../reference/contracts/workflow-yaml-spec.md).

## Let discovery shape the team

In chat try “Preview an adaptive project review.” Plan allows a preview. A direct request to run can start discovery immediately. To check the scope first, say “Run an adaptive workflow after I approve the scope.” Check the recipients, read scope and effort. Planning can cost money. The scout’s findings determine which jobs follow. The final model can receive every usable review, including optional ones.

Check the status in Activity even if the reply says the model will check later. If the review was interrupted, no further checks are scheduled. Inspect the last attempt and `/cost` before starting another review. For missing evidence, narrow the assignment to a named path. Compare quotations, line numbers and boundary values against the actual files.

Open `/activity` → **Workflows**, select a run and press Enter. Read the details. Press Esc once for the controls. **Pause new tasks** lets sent calls finish and the deadline keeps running. Use **Resume waiting tasks** to continue. **Guide** can request a checkpoint or send direction at the next update. Stopping the scout, sole follow-up or final synthesis stops the review. Inspect each attempt, disputed claims and missing reports. Check which task will repeat before approving a repair. Read the gaps before accepting partial coverage. A failed attempt may still cost money.

In the same idle chat, choose **Continue with** on an eligible reviewer, then type `Follow up: Check the examples`. For a fresh opinion choose **New reviewer** and type `New reviewer: Check the examples`. Review who receives it. **Release context** or restarting ends live continuity. Earlier reports can remain in history.

**Run from the brief again** opens a report. Read or copy the brief. Return to chat, edit the brief there and submit it as a new request.

To save a fixed team, wait for the chat to be idle outside Plan mode. In Activity open the revision you want, press Esc once and choose **Save a fixed workflow** if available. Return to the same chat and type `Save fixed workflow` as the next message. Check the proposed file before approving it. From Home use `/run` with a fresh goal and task instructions. Confirm separately. The saved team is fixed and skips discovery.

## From the shell

```bash
relavium run ./compare.relavium.yaml --input price=50 --json
relavium run ./pricing.relavium.yaml --input price=49 --json
relavium run ./pricing.relavium.yaml --input price=50 --json
```
