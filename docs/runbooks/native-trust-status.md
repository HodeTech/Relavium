# Check native CLI trust and renewal deadlines

Use the [operator check](../../tools/native-cli/trust_status.py) from a
reviewed checkout with the [pinned Python environment](rehearse-native-cli.md#locked-environment-and-private-paths).
The two commands below run from `tools/native-cli`. Neither needs a signing
key, storage credential or write permission.

## Before the first release

Run `"$py" -B trust_status.py root` offline. Compare the printed
`pinSha256` with the independently recorded digest from the
[root ceremony](../roadmap/phases/cli-native-distribution.md#key-custody-and-renewal).
Check the identities of the custodians and the recovery record separately.
The tool verifies the public key layout, signatures and remaining validity.
It cannot determine who holds the private keys.

The only accepted file is `host/production/1.root.json` from the release
source. If it is missing or invalid, stop. Never copy a rehearsal root or
bootstrap trust from the network. Keep this initial pin across rotations.

## Once metadata is live

Run `"$py" -B trust_status.py watch` after each promotion and at least
hourly between promotions. Put a timeout on the job and arrange for the
release owner to receive failures and missed checks. This command reads
only `https://updates.relavium.ai/metadata/`. It checks that the public
initial root matches the pin and follows signed rotations to the current
root before checking expiry. It verifies the timestamp, snapshot and
targets with [python-tuf](../decisions/0277-use-tough-and-python-tuf-for-native-delivery.md).

Compare the reported versions against the independent publication journal.
This is a point-in-time freshness check. It retains no version history,
downloads no release archives and grants no publication authority. Keep
the [promotion and recovery checks](rehearse-native-cli.md#promote-and-recover)
and installation tests in place.

| Result | Operator action |
| --- | --- |
| All roles `ok` | Record the UTC expirations and versions. Investigate any disagreement with the journal. |
| A role is `due` | Follow the [renewal schedule](../roadmap/phases/cli-native-distribution.md#key-custody-and-renewal) for that role. Recheck the public result. |
| Timestamp is `page` | Fewer than 24 hours remain. Page the release owner immediately. |
| Verification fails or the job times out | Stop promotions and alert the release owner. Check the clock, source pin, public cache policy and signed chain against the protected checkpoint. Use the recovery procedure if a role expired. |

Each command exits with zero only when all roles it checked are `ok`.
After rotation use `watch` for expiry decisions. The original root can
expire while a valid successor remains in service.
