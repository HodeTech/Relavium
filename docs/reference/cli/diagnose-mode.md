# Local diagnostic recordings

Open [Diagnostics in Settings](settings.md#diagnostics) to inspect files,
control recording or prepare a support copy in the development CLI.
[ADR-0234](../../decisions/0234-record-classified-cli-failures-without-user-content.md)
defines the observation boundary,
[ADR-0235](../../decisions/0235-keep-diagnostic-recordings-under-local-operator-control.md)
governs consent and [ADR-0250](../../decisions/0250-coordinate-private-diagnostic-files-in-the-cli-adapter.md)
governs storage. For the status of each producer and qualification
evidence, see the [source register](../../roadmap/phases/mvp-12/diagnose-sources.md)
and [implementation record](../../roadmap/phases/mvp-12/implementation-log.md).

## Participation

Recording starts Off. An eligible CLI checks for a candidate once at
execution, before ordinary configuration and store loading. An absent,
unreadable or unverified grant authorizes nothing. The development build enables this path on macOS arm64 with a
matching native component and verified private storage. Other targets
stay closed pending qualification. An isolated child checks the candidate. Status, preferences and grant are independent of chat
history, project files, `--config` and preference recovery. Viewing
Settings can initialize private bookkeeping. It cannot authorize capture.

The initiating CLI and new eligible commands under that operator home
participate across projects, including scripts. Already running
nonparticipants stay out. Starting a new generation does not enroll a
participant in the previous one. Help, version, internal child startup,
early argument rejection and failures before admission are outside
capture. A queue holds only incidents observed after admission in that
command. No replay, second event consumer or interpretation of displayed
output is involved.

The default deadline is 30 minutes. The other choices are 15 minutes,
60 minutes and **Until stopped**. The reviewed time is absolute. A restart
does not renew it. Shortening uses the original start, including when leaving
**Until stopped**, and can end recording immediately. Both clocks are
checked again on confirmation. Observed expiry retires the generation under
the operator lock. A failed withdrawal remains unconfirmed. A separately approved increase uses the newly
reviewed time. Changing only the folder preserves the deadline. A folder
or deadline change ends the old generation. The initiating command tries
to finish its old batch in the original folder. A failed save requires
another review before abandoning pending records. Even with zero pending
events, an unconfirmed end requires a separate review before switching. Other writers may lose
their pending events.

The writer checks authority during recording and immediately before
publication under the lock that serializes withdrawal. An operation
already dispatched may finish before Stop acquires that lock. A recorded
timeout cannot prove that it did or did not finish. Stop seals intake
here, tries the final local save and requests durable withdrawal for
the reviewed generation. Only a confirmed withdrawal rules out further
publication under that generation. A failed save, an unconfirmed recording end and a failed withdrawal
are separate outcomes. Check the current state before acting again.

## Files and limits

The control directory is `~/.relavium/diagnose-control/`. The default
log directory is `~/.relavium/diagnostics/`. For a custom local parent
the CLI reserves a private `.relavium-diagnostics/` child. Review its
complete path. The host rejects unverified ownership or permissions,
links, repository ancestry and unsupported filesystems. Use a local
folder outside sync and backup services. The files are plaintext.
Programs with the same privileges can still read or copy them.

| Item | Bound and behaviour |
| --- | --- |
| Queue per participating command | 256 events and 256 KiB, with one reserved fatal slot. A higher severity can displace a queued warning outside the batch in flight. Dropped and rejected counts are separate from confirmed writes. |
| Saving | Default 10 seconds from the oldest pending event, configurable from 1 to 300 seconds. Pressure at 75% of either limit requests an early save. An empty interval creates no log. A changed interval reschedules outstanding work without reissuing the original operation. |
| Recording | One ordered stream per invocation and generation, split into private `log-<random>.jsonl` parts up to 2 MiB. A write interval is independent of rotation. |
| Log retention per managed folder | Up to 20 MiB of log data, 128 parts and 128 recordings. Default seven days since last activity, configurable to 1, 3, 7 or 14. Cleanup runs during recording and on activation. Under pressure the oldest eligible closed recordings can go sooner. |
| Reports | Up to 64 independent `support-<random>.txt` files per managed folder, at most 24 KiB each. They stay until removed separately. |
| Locations | Up to 48 remembered private destinations. Switching folders never migrates existing recordings. Review and remove old files in their original locations. |

Use the saved spelling when returning to an existing folder. The CLI
checks the folder identity and rejects another spelling of the same
destination or a folder managed by a different operator home.
While recording, each periodic cleanup removes up to two expired
recordings and releases the locks before the next check. A new save
can still require earlier eviction to make room.

Before reducing retention or returning to a remembered folder, check
how many closed recordings there already meet the proposed age limit. A change in the affected
set invalidates the review. A separate reservation must be acknowledged
before the first batch can be saved. A retry of that batch after removal
or eviction cannot create a replacement. An acknowledged reservation
can survive a writer restart before the first save. A reservation
without rows can still expire or be evicted at the storage limit.
If a folder or deadline change could not confirm the prior recording
end and you cancel the change, **Retry write** checks the old recording
first. Further events go into a separate log when that check succeeds.
An open Settings view does not keep an earlier writer's claim after
the command observes withdrawal.

A failure to verify consent stops intake in this CLI. If the writer
disconnects, no new events enter the queue until a replacement verifies
the same permission. Events during that gap cannot be recovered.
After reconnection, **Recording interrupted** and **Partial** mark
a break in coverage. A closed log can have a confirmed end and still
show gaps in the support preview. No event count is inferred for the
interruption.
A failed write to
a verified destination can leave events pending for Retry write. Follow
the state in Diagnostics. An open overview can show changes made by
another command without enrolling this CLI. A busy or timed out
background refresh keeps the current selection and retries on the next
tick. The writer still checks the reviewed state before a change.
On a narrow Home the
indicator may read `Diag partial` or `Diag incomplete`.

Private control state, inventory, claims and staging files belong to the
adapter. Do not rename, replace or edit them. The writer checks identity
and closure before removal. A missing acknowledgement, busy claim,
unknown entry or unverified file can prevent a save or removal. Only
recognized closed recordings qualify for log cleanup. Keep the original
location available to reconcile uncertain outcomes. Retrieval and
removal remain possible while recording is Off.

If **Repair diagnostic settings** appears, review the listed damage
before confirming. With valid active consent and damaged preferences,
use **Stop and save** first. Unreadable consent authorizes no recording.
The reset replaces damaged consent with Off and damaged preferences with
defaults. It keeps intact files, logs and support copies. If a control
file changes during review, refresh and review again. The CLI refuses
unverified ownership, unsafe storage and unsupported file versions.

Resetting preferences clears the remembered folder list. To reconnect
while Off, open **Log folder** and select **Use default folder** or
**Choose local parent** for a previous custom location. Check the full
path and the reconnection notice, then confirm. Open **Review logs**.
Repeat for each location. Only a verified inventory belonging to this
operator home can be linked. Reconnecting never starts recording.

Normal shutdown attempts a bounded final save. A fatal failure can
request an immediate save within the remaining termination budget.
If it arrives while the log is closing, the writer tries once to mark
a gap on that recording. No new deadline is granted.
Expiry discards unpublished events. A
native abort, hard kill, power loss, clock uncertainty, storage failure
or resource exhaustion can leave gaps or no trace. File absence does
not establish that an operation failed before delivery.

The [native writer](../../../apps/cli/native/fs-metadata/src/diagnostic.rs)
checks both the wall-clock window and a host-local elapsed deadline.
The macOS adapter uses `CLOCK_MONOTONIC_RAW`. The Linux adapter uses
`CLOCK_BOOTTIME`, which includes suspended time. Never transfer elapsed
values between hosts. These checks do not enable recording on an unsupported host.

If a newly created directory cannot be verified, setup may leave an empty
private directory behind. Cleanup requires proof of the directory identity
and emptiness. Its presence does not authorize recording.

## Version 1 event rows

Each complete row is canonical, compact UTF-8 JSON followed by LF,
at most 1,024 bytes including LF. Use
[`readDiagnosticLine` and `DIAGNOSTIC_SITES`](../../../packages/shared/src/diagnostic-incident.ts)
for the exact closed field order, value sets, severity and descriptions.
The parser takes a line without its LF. Reject duplicate and extra
fields, alternate encodings, invalid combinations and noncanonical data.
Treat an incomplete tail as missing evidence.

| Fields | Meaning |
| --- | --- |
| `version`, `utc`, `order` | Version 1, UTC time to seconds and positive observation order within this recording. A gap is possible. |
| `product`, `platform`, `node` | Numeric CLI version, coarse OS family and Node major. Prerelease and build suffixes are recorded as `-dev` to withhold private labels. |
| `site` | Fixed product code. Its registry entry supplies level, component, operation and explanation. No exception or message text. |
| `stream`, `sequence`, `event` | Optional group identifying a local stream ordinal, source sequence and event kind. Event bodies stay at their producer. |
| `operation`, `occurrence`, `attempt` | A linked operation includes all three. Attempt alone can describe a retry. Distinct occurrences can share an attempt number. |
| `stage`, `delivery`, `recovery` | Optional closed classifications. Missing or unknown delivery never proves a request was unsent. |

No prompts, tool inputs or outputs, raw errors, provider or server
responses, credential values, names, URLs, paths, user identifiers or
hashes of user data belong in rows. The managed destination necessarily
appears in private control state and in the local confirmation. Neither
belongs in a report.

## Support copies

Choose one incident. On the first page, **Last error** marks the
matching entry or provides a shortcut when it is on another page.
An optional view can include linked events for
the same operation or nearby events within 30 seconds on either side,
up to 12 events from that recording. Check the count, omissions,
uncertainty and gaps. Environment information is optional and starts
omitted. The [formatter](../../../apps/cli/src/diagnostics/report.ts)
uses relative seconds and fresh local numbering. The destination, byte
count, page wrapping and preview delimiters surround the text on screen.

The writer rechecks a single-use review within two minutes, including
the selected evidence, report bytes and destination. A changed selection
requires a fresh preview. Confirmation saves exactly the reviewed UTF-8
text to a fresh private file. Nothing is sent or copied to the clipboard.
Removing the recording leaves the report. Removing the report leaves
the recording. Copies made outside the CLI need separate handling.

> Before sharing logs with technical support, check them for personal information and secrets.
