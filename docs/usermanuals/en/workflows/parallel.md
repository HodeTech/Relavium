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

## From the shell

```bash
relavium run ./compare.relavium.yaml --input price=50 --json
relavium run ./pricing.relavium.yaml --input price=49 --json
relavium run ./pricing.relavium.yaml --input price=50 --json
```
