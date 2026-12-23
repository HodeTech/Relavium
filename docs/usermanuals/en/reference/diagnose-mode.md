# Diagnose a problem and prepare a support report

Use **Diagnostics** in the development CLI to record a problem you can reproduce. Recording starts off. It cannot recover earlier failures. Relavium sends nothing to support. The published CLI may lack these controls.

## Before you start

Check [troubleshooting](troubleshooting.md) first. Use `/doctor` to check your installation and [run history](../workflows/runs.md) to see what finished. A provider test can make a paid request. Diagnostics itself makes no provider call.

This build enables recording on Apple silicon Macs with the matching native component and a verified private local folder. Other platforms and unverified storage are unavailable. A recording can reveal when you used the CLI. Its files are local plaintext. Pick a folder outside projects, shared storage, backups and sync services.

## Set up a short recording

1. On Home or between chat turns, press Ctrl+P to open [Settings](../getting-started/settings.md) without losing your draft. Choose **Diagnostics**. You can also press `/` inside Settings and search for `logs`. From an empty prompt use `/settings diagnostics`.
2. Open **Log folder** and **Show full location**. The default is `~/.relavium/diagnostics/`. To change it, choose **Choose local parent** and enter the absolute path of an existing private folder. New logs go in its `.relavium-diagnostics/` subfolder. If verification fails, correct the path or press Esc and choose **Use default folder**.
3. **Write every** defaults to 10 seconds. Choose another interval from 1 to 300 seconds if needed. **Stop after** defaults to 30 minutes. You can also choose 15 or 60 minutes or **Until stopped**. Review each change. Read all pages with Page Down, press Enter and use Ctrl+Y once the confirmation is ready. Changing preferences while Off leaves recording off.
4. Select **Diagnose mode**. Check the full destination, deadline and scope. This CLI and new commands under your operator home, including scripts and other projects, can record. Other commands already running stay out. Confirm only if that scope is appropriate.
5. Look for **Stop and save** and the recording status. Esc returns to the previous screen. Close Settings to resume editing your draft. A restart keeps the same deadline. A shorter limit counts from the original start and can stop recording immediately. **Until stopped** continues across restarts.

## Try a safe example

Use another terminal with the same development build and operator home. In a new empty folder, make sure the example file is absent. Run this command once.

```bash
relavium --json run FAILED_SAMPLE.yaml
```

Expect exit code 2. The CLI cannot start the missing workflow. Return to **Diagnostics** in your first terminal. The second command saved its own event on exit. The first terminal can still show zero pending events.

A pending count means this CLI has events waiting to be saved. Choose **Save now** to write them sooner. **Retry write** retries only the local save. Before repeating an actual request, check whether it was delivered, charged or changed files. An unknown outcome may mean it already took effect.

Select **Stop and save**. Check the local counts for saved, lost and unconfirmed events and the separate message about stopping for the operator home. Other commands may lose pending events. If stopping is unconfirmed, press Enter or Esc to return to Diagnostics. The state refreshes. If **Stop and save** is still available, try it again.

## Review one incident while Off

1. Open **Review logs**. Select the recording by time. Use **Other folders** for an earlier destination. Look for the last error or choose an event. For the example, look for **Start command**.
2. Leave **Include environment** at **No** to omit CLI version, Node version and operating system. Choose **Preview this incident** for one event. For more context, choose **Include related attempts** when available to see events linked to that operation. **Include nearby events** shows up to 12 events from this recording within 30 seconds on either side. Some may be unrelated.
3. Check the number of events, gaps, omitted items, exact local path and byte count. **Time unknown** means the report could not establish the elapsed time. **Delivery unknown** means the request may have reached its destination. Page through the entire report. Press Esc to cancel. To save a separate private copy, press Enter and confirm with a fresh Ctrl+Y. Check the receipt for the saved path.

A sample with one event looks like this.

```text
Relavium support report
Environment omitted
1 event · 0 other valid events omitted
No known gaps in the saved rows.

+0 s · error · CLI · Start command
invocation_refused
The command could not start.
Delivery unknown

Check existing work before repeating an operation.
```

> Before sharing logs with technical support, check them for personal information and secrets.

Open the saved `support-….txt` file locally and read it again. Share only the reviewed copy yourself if appropriate. Never send credentials, the whole folder, a history database or a crash dump. The CLI records fixed technical codes, order, time and available evidence about retries or delivery. Prompts, tool output, private paths, URLs and credentials stay out of event rows. See [privacy and storage](privacy.md).

## Handle gaps and remove files

Before changing the folder or **Stop after**, use **Save now** in each participating CLI with pending events. Even extending the deadline ends the previous recording. Other CLIs can lose pending events and stop participating. Recheck the status in each CLI and look for lost events under **Previous**.

If access changes or the disk fills up, check the pending count. Restore access to the original private folder or make space, then retry the write. A folder change starts a separate recording with the existing deadline. Read the second review carefully. You may lose pending events, or the old recording may lack a confirmed end even if every event was saved. Old recordings stay in place. A crash, forced exit or expired window can leave missing events.

If the writer disconnects, recording pauses until the CLI verifies the same permission. A later **Recording interrupted** message means events may be missing even after a successful save. Check for gaps in the preview.

If **Repair diagnostic settings** appears, use **Stop and save** first if recording is active. Check the listed files before you confirm. Repair replaces damaged consent with Off and damaged preferences with defaults. Saved logs and reports stay in place. Recording stays off.

If preferences were reset, open **Log folder**. Choose **Use default folder** or **Choose local parent** for an earlier location. Check the full path and confirm the reconnection. Repeat for each folder and open **Review logs**. If the CLI cannot verify a folder, leave its files in place.

If the CLI cannot reopen, inspect only a known private `log-….jsonl` file with a local plain text viewer. Read complete lines only. Treat an incomplete tail as missing evidence. Leave unfamiliar files, links and control files alone. Do not upload a raw log to a web viewer.

**Keep logs** defaults to seven days. Choose 1, 3, 7 or 14 days. Before shortening this period, check the number of closed recordings eligible for cleanup. A new part starts at the 2 MiB limit. The folder holds up to 20 MiB of log data and 128 parts. Cleanup can remove older closed recordings sooner to make space. It runs while active and on the next start.

In **Review logs**, open a closed recording and choose **Remove this recording**. Review and confirm removal. Separately select a report row to review and remove that copy. Reports survive log cleanup. Copies you made elsewhere require separate removal. Chat and workflow history stay intact.

See the [Diagnose mode reference](../../../reference/cli/diagnose-mode.md) for recording limits, retention and export rules.
