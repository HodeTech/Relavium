# Deploy the Relavium website to Hetzner

The static [website source](../../site/) is served at [relavium.ai](https://relavium.ai/) by Caddy
on the Helsinki Hetzner server that hosts Catalog. The website has its own service account, SSH
listener and release directory. See the [workflow](../../.github/workflows/website-hetzner.yml)
and [host configuration](../../infra/hetzner/).

## Shared host and isolated tests

**Verified 2026-12-20.** The website and Catalog share `catalog-prod-01` in Helsinki, a
Hetzner CX33 running Ubuntu 24.04 LTS (4 shared vCPUs, 8 GB RAM, 80 GB local disk).
The in-place upgrade kept `2.29.222.99`. Website production still follows
`/srv/relavium-website/current`. The release check on loopback port 7080 is temporary.

| Test surface | How to reach it | Operator boundary |
| --- | --- | --- |
| Website | [test-www.relavium.ai](https://test-www.relavium.ai/) | Frozen website copy with its own release pointer. |
| Catalog browser | [test-catalog.relavium.ai/catalog/](https://test-catalog.relavium.ai/catalog/) | Frozen Catalog browser copy without feed publication. |
| Relavium Portal and Admin | [test-portal.relavium.ai](https://test-portal.relavium.ai/) and [test-admin.relavium.ai](https://test-admin.relavium.ai/) | Offline examples behind `portal-test.caddy`. SSH fallback via `sh infra/hetzner/portal.command` in the Portal repository, ports 18788 and 18789. |
| Relavium API and gateway | `test-api.relavium.ai` and `test-gateway.relavium.ai` | Reserved. Caddy returns 503 after authentication. |
| StatusTide reader | [test-status.statustide.relavium.ai](https://test-status.statustide.relavium.ai/) and [test-status.relavium.ai](https://test-status.relavium.ai/) | Same synthetic Relavium example on port 18787 behind `statustide-test.caddy`. The old `statustide.relavium.ai` redirects to the first address. Keep `status.relavium.ai` for independent production status. |
| StatusTide management | `test-management.statustide.relavium.ai` and `test-admin.statustide.relavium.ai` | Reserved for customer operators and HodeTech staff respectively. Both return 503 after authentication. |

All ten test hosts have individual Hostinger A records pointing to `2.29.222.99` (TTL 300 seconds).
Use HTTPS, username `preview` and a separate password per host. Expect 401 before sign-in.
System Caddy loads `/etc/caddy/relavium-sites/*.caddy`. Keep test passwords, hashes and
artifacts outside public releases. Save the previous snippet outside the import directory,
run `caddy validate --config /etc/caddy/Caddyfile` before `systemctl reload caddy` and
restore the saved snippet on failure. If credentials are unavailable on a replacement host,
withhold the affected test snippet until its access controls can be restored.

Only the Portal and StatusTide processes share `previews.slice` (two CPUs and 3 GiB).
System Caddy serves the website and Catalog test copies directly. Each repository owns
its own rollback. The test copies are frozen and can contain links to live websites.

### Website test copy

[website-test.caddy](../../infra/hetzner/website-test.caddy) serves
`/opt/relavium-previews/website/current`. Release `20261220-01` contains 37 website files from production release
`88c0fef9c6471dbb3095f0f992a15a420408d50696b44c0719144943b6258cf7`.
The temporary loopback check on 7080 remains part of production deployment.
Production deployments leave the test `current` pointer unchanged.

Test publication now uses the [manual Helsinki workflow](#publish-to-helsinki-test).
Keep the frozen root-owned baseline available for recovery.

Use the operator's `~/.config/relavium-test/www.netrc` (0600). Store only the username and
bcrypt hash in `/etc/caddy/private/www-test.users` (root:caddy, 0640). Never put credentials
in URLs or diagnostic output. On the operator workstation check for 401 then 200.

```sh
url=https://test-www.relavium.ai/
curl -q -sS -o /dev/null -w '%{http_code}\n' "$url"
curl -q -sS --netrc-file "$HOME/.config/relavium-test/www.netrc" -o /dev/null -w '%{http_code}\n' "$url"
```

Also check the test manual at `/docs/`, stylesheet and installer response. After shared
changes check both live sites, the www redirect and Catalog provider directory.

## Publish to Helsinki test

**Manual only.** [Helsinki test · Relavium website](../../.github/workflows/helsinki-test.yml) deploys only a maintainer dispatch from the current `development` HEAD. A push never publishes a test release.

**First activation.** Include the reviewed workflow on `development` when authorized. [GitHub dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) also requires the workflow file on the default branch, `main`. Land the workflow there through normal review. Keep the deployment selection on `development`. The GitHub environment and receiver were prepared on 2026-12-20. The initial setup made no push or remote workflow run.

1. Confirm the desired revision on GitHub. As `cemililik`, open [Actions](https://github.com/HodeTech/Relavium/actions/workflows/helsinki-test.yml), select **Helsinki test · Relavium website**, click **Run workflow**, choose **development** and confirm. The same identity is required for reruns.
2. Follow validation, packaging and the `helsinki-test` deployment in that run. For the CLI equivalent, run the following once instead of using the button.

```sh
gh workflow run helsinki-test.yml --repo HodeTech/Relavium --ref development
gh run list --repo HodeTech/Relavium --workflow helsinki-test.yml --event workflow_dispatch --limit 3
```

The job checks the manual, JavaScript, installer, packaging, receiver and browser behavior. It packages the tracked website using the existing allowlist. Only [test-www.relavium.ai](https://test-www.relavium.ai/) changes. Production publication still uses the separate website workflow on `main` and its temporary check on port 7080.

The deployment job downloads the checked archive, verifies SHA-256, rejects stale commits and uses `test-website` on TCP 2224. Only the GitHub environment holds `TEST_DEPLOY_KEY`. Its variables are `TEST_DEPLOY_HOST` and `TEST_KNOWN_HOSTS`. Never use operator keys or browser passwords in Actions. The archive expires after seven days. The runner verifies the expected anonymous HTTPS 401. Verify the authenticated page and assets using the local checks above.

**Recovery.** The receiver restores the previous pointer on a failed activation check. A runner network failure after activation can leave the new release active. Inspect `ci/active` and `ci/previous` before deciding. The following commands are for the operator on the VM. Run the last line only to reverse a completed publication with a known previous release.

```sh
cd /opt/relavium-previews/website
readlink ci/active
readlink ci/previous
sudo -u test-website /usr/bin/python3 -I /usr/local/libexec/test-deploy/receive.py rollback
```

Recheck the test URL and both live sites. Keep `current -> ci/active` and the root-owned `baseline` link intact. Before the first successful test publication, `ci/previous` is absent. Each rollback swaps the active and previous releases.

## Release integrity and cache policy

Both publishing jobs regenerate the manual with the exact GitHub commit
immediately before packaging. The same revision owns the source button and
external repository links. The checked-in, reproducible preview uses the
default branch. The bundle command resolves its checkout from the script.

Documents, scripts and the installer revalidate. Public images and fonts
can stay cached for one hour. They have stable names, so avoid an immutable
cache policy. Keep HSTS on each configured public host. Require evidence
of HTTPS on every subdomain and a recovery plan before opting into
[subdomain enforcement or preloading](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security).

The SSH unit uses [ProtectSystem=full](https://man7.org/linux/man-pages/man5/systemd.exec.5.html)
to mount the configuration tree read-only where systemd file system
namespacing is available. The receiver still needs the release store.
Under the release lock it removes only private, receiver-owned incoming
directories with a matching generated name older than one day. Cleanup
errors produce a warning and preserve the current publication.

## Check the archive locally

From the repository root, run the following in Bash or Zsh. This lists the validated files
without contacting the server. The packager writes the tar archive to standard output and
reports the file count and size on standard error.

```sh
(set -o pipefail && python3 infra/hetzner/website-deploy.py bundle | tar -tf -)
```

Run `python3 -B tools/website/test-packaging.py` and `python3 -B tools/website/test-receiver.py`
for offline archive, receiver and rollback checks. The first command also verifies the tracked
icons and exercises [brand export](../../assets/brand/README.md) on macOS. Follow the
[site release checks](../../site/README.md#release-checks) for the browser and engine tests.

For installer changes, run `python3 tools/website/build-installers.py --check`, `bash -n site/install.sh` and
`python3 -B tools/website/test-installer.py`, then complete the
[installer checks](../../site/README.md#manual-and-installer).
A working version command alone does not exercise the history database.

Only tracked files under `site/` enter the bundle. Keep new assets inside `assets/` and check
their names against `ASSET` in [the receiver](../../infra/hetzner/website-deploy.py). New
top-level files require a reviewed update to `ROOT_FILES`, fixtures and the installed receiver
before publication. The packager and receiver require the same set and check static HTML and CSS
file references. Keep the archive below 8 MiB and at most 128 files.

**Before the first Windows installer deployment**, follow the host upgrade below.
The 2026-12-16 host configuration predates these downloads. Install the receiver
that requires `install.ps1` and `install.cmd` alongside `install.sh` and the manual.
Validate that the shared Caddy snippet serves all three files as plain text
and keeps both `/docs` and `/docs/` working. Complete the Windows installation
and history check in the website workflow before publishing.
Regenerate the page from the [manual sources](../usermanuals/README.md) before packaging.
Run `python3 tools/website/build-docs.py --check` and the [offline installer tests](../../site/README.md#manual-and-installer).

## Upgrade an existing host to staged previews

Use a maintainer-approved operator session for host upgrades. The receiver
and **both** Caddy files form one upgrade. Mixing versions can expose staging publicly or
compare against the old website. Leave `RELAVIUM_WEBSITE_ROOT` and `RELAVIUM_WEBSITE_PORT`
unset on the host.

1. Suspend publication, wait for running jobs and receiver processes to finish, and stop
   `relavium-website-deploy-sshd`. Keep the separate operator SSH session open. Record
   `readlink /srv/relavium-website/current` and save the installed files outside the Caddy
   import directory. Keep the current release in place.
2. Install the receiver, listener and Caddy files together as described in
   [Host recovery](#host-recovery). If the public listener has already been enabled, replace
   `website-public.caddy` at the same time as `website-preview.caddy`. Before DNS cutover
   install only the preview file. Validate the full Caddy configuration **before** reloading.
   Public HTTPS must still serve the existing release via `current`. Only the loopback listener
   follows `preview`, which normally does not exist between checks.
3. For an existing site, use the [rollback command](#roll-back-a-release) with the recorded
   digest to exercise preview on the same release. Verify HTTPS and the unchanged digest.
   Start the dedicated listener, verify the forced `check` command and resume publication.
   If any step fails, leave publication paused. Restore the saved files as a set, validate and
   reload Caddy and systemd, and verify the original site before re-enabling the listener.

After a release with the custom page, check that `/missing/example?lang=tr` returns HTTP
404, keeps its URL and links back to the localized homepage. Check security headers on
both success and error responses. HSTS applies to the public apex for one year. Keep a valid
HTTPS endpoint available during DNS changes and rollback.

## Publish an update

1. Merge the reviewed website changes from `development` into `main` through a pull request.
2. As `cemililik`, open [Relavium website in Actions](https://github.com/HodeTech/Relavium/actions/workflows/website-hetzner.yml)
   and run the workflow against `main`. Keep **Verify public HTTPS** enabled for routine releases.
3. On the run page, choose **Review deployments**, select **website-hetzner-production** and
   approve. This environment accepts deployments from the `main` branch with `cemililik` as its
   sole reviewer. Administrator bypass is disabled. The workflow also checks who started the run
   and who requested any rerun.
4. Check the deploy job output for the release digest. Caddy's loopback listener verifies every
   uploaded file byte for byte. When public HTTPS verification is enabled, the job also compares
   the public homepage, `/docs`, `/install.sh`, `/install.ps1` and `/install.cmd` with the approved archive.
   It checks the first response from [www](#verify-the-www-redirect).
   A public check failure happens after activation. Inspect the current
   digest and public routing, then use the operator rollback
   procedure if appropriate. The upload credential cannot roll back a release.
5. A cleanup warning means activation succeeded. Inspect disk use and retained releases
   before another publication. Never remove the current or previous release.

## First publication and DNS

Use the same approval flow with **Verify public HTTPS** disabled for the first upload. This verifies
the reviewed archive through the loopback listener at `http://127.0.0.1:7080/`. Once it passes,
install `infra/hetzner/website-public.caddy` as
`/etc/caddy/relavium-sites/website-public.caddy`, validate and reload Caddy, and set the Hostinger
`relavium.ai` apex (`@`) A record to `2.29.222.99` at the agreed cutover. Record the previous A
value and TTL. Check for a conflicting apex AAAA record. Keep all DNS records unrelated to the
apex web service, including any mail records. The `relavium.com` apex redirect and Catalog domains
already use their own configuration.

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
dig +short A relavium.ai
dig +short AAAA relavium.ai
curl -fsSI https://relavium.ai/
curl -fsSI https://catalog.relavium.ai/catalog/
```

After DNS propagates, compare the HTTPS homepage with the approved archive and check the font,
image and YAML requests in the browser. Caddy obtains the certificate for `relavium.ai` once
the domain can reach its HTTP and HTTPS listeners. Restore the saved apex record if DNS cutover
must be reverted.

## Verify the www redirect

The [public Caddy configuration](../../infra/hetzner/website-public.caddy)
serves the apex and redirects both HTTP and HTTPS requests for
`www.relavium.ai` directly to `https://relavium.ai`. Keep the existing www
alias pointing at the apex. Caddy manages the certificate for each name.
The website archive contains no host configuration. After a host change,
validate the complete Caddyfile before reloading and keep the previous
public file outside the import directory for rollback.

Require the exact first redirect over both protocols. A second hop,
including a loop, fails the separate destination check. After deploying
the host configuration verify the HTTPS alias also serves HSTS.

```sh
set -eu
for scheme in http https; do
  redirect=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code} %{redirect_url}' \
    "$scheme://www.relavium.ai/docs?lang=tr")
  test "$redirect" = '308 https://relavium.ai/docs?lang=tr'
done
status=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' 'https://relavium.ai/docs?lang=tr')
test "$status" = '200'
curl -sSI --max-time 20 'https://www.relavium.ai/docs?lang=tr' \
  | grep -i '^strict-transport-security: max-age=31536000'
```

## Host recovery

- Use a system account named `relavium-web-deploy` with a locked password, `/bin/sh` and
  `/srv/relavium-website` as its home. Give it ownership of that directory and its `releases/`
  subdirectory with mode `0755` for Caddy read access. Set up a dedicated Ed25519 deployment key.
- Install `website-deploy.py` as `/usr/local/libexec/relavium-website-deploy.py`,
  `website-deploy-sshd.conf` as `/etc/ssh/relavium-website-deploy-sshd.conf`, and the service
  file as `/etc/systemd/system/relavium-website-deploy-sshd.service`. Keep them root-owned.
  Install the public key with the `restrict` option in the root-owned
  `/etc/ssh/relavium-website-deploy.authorized_keys` file. Validate the listener with `sshd -t -f`,
  enable the service and allow TCP 2223 in the Hetzner host firewall.
- Store the private deploy key as the `WEBSITE_DEPLOY_SSH_KEY` secret in the
  `website-hetzner-production` GitHub environment. Set `WEBSITE_DEPLOY_KNOWN_HOSTS` as an
  environment **variable** (`vars.WEBSITE_DEPLOY_KNOWN_HOSTS`) from the host's Ed25519 key verified through the operator session. Use the
  `[2.29.222.99]:2223` known-hosts address. To verify the credential without publishing, use the
  forced SSH command `check`.
- Install `website-preview.caddy` as `/etc/caddy/relavium-sites/website-preview.caddy`. Ensure the
  shared `/etc/caddy/Caddyfile` ends with `import relavium-sites/*.caddy`, including when it is
  restored from Catalog configuration. The preview file defines the shared snippet and
  must sort before the public file. Validate the combined file before reloading Caddy.
- In repository Settings → Environments, create or audit `website-hetzner-production`.
  Select only the `main` branch, require `cemililik` as reviewer, allow that reviewer to
  approve their own dispatch and disable administrator bypass. Confirm that the workflow
  waits for this review and that no upload credential is present in earlier jobs.

From the reviewed checkout on the host, after creating the account and installing its
restricted public key, use the following commands. Save backups before replacing existing
files. Keep the authorized public key readable by the deployment account.

```sh
sudo install -d -o relavium-web-deploy -g relavium-web-deploy -m 0755 \
  /srv/relavium-website /srv/relavium-website/releases
sudo install -d -o root -g root -m 0755 /usr/local/libexec /etc/caddy/relavium-sites /run/sshd
sudo install -o root -g root -m 0644 infra/hetzner/website-deploy.py /usr/local/libexec/relavium-website-deploy.py
sudo install -o root -g root -m 0644 infra/hetzner/website-deploy-sshd.conf /etc/ssh/relavium-website-deploy-sshd.conf
sudo install -o root -g root -m 0644 infra/hetzner/website-deploy-sshd.service /etc/systemd/system/relavium-website-deploy-sshd.service
sudo chown root:root /etc/ssh/relavium-website-deploy.authorized_keys
sudo chmod 0644 /etc/ssh/relavium-website-deploy.authorized_keys
sudo install -o root -g root -m 0644 infra/hetzner/website-preview.caddy /etc/caddy/relavium-sites/
if sudo test -f /etc/caddy/relavium-sites/website-public.caddy; then
  sudo install -o root -g root -m 0644 infra/hetzner/website-public.caddy /etc/caddy/relavium-sites/
fi
sudo /usr/sbin/sshd -t -f /etc/ssh/relavium-website-deploy-sshd.conf
sudo systemctl daemon-reload
sudo systemd-analyze verify /etc/systemd/system/relavium-website-deploy-sshd.service
sudo systemd-analyze security relavium-website-deploy-sshd.service
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

Stop on any error. After the checks above, start the listener with
`sudo systemctl enable --now relavium-website-deploy-sshd.service`. Verify the service's
PAM session and forced command under its systemd restrictions.

## Roll back a release

With maintainer approval, use the operator SSH session to select a retained release digest.
The receiver rebuilds the sorted archive and compares its SHA-256 digest with the selected
release name. A missing or changed file blocks activation. Older bundles from before the
custom 404 page remain eligible when their digest matches. The receiver then verifies
the candidate through the loopback-only `preview` pointer with a
60-second deadline. The SSH upload command has a 120-second timeout. The operator
command below applies the same bound to rollback, including the wait for the lock. It replaces `current` atomically
only after verification. If SSH disconnects, inspect `current` before retrying. The next
preview replaces any stale preview link. Review public HTTPS afterwards.

```sh
readlink /srv/relavium-website/current
ls -lt /srv/relavium-website/releases/
sudo -u relavium-web-deploy /usr/bin/timeout 120 /usr/bin/python3 -I \
  /usr/local/libexec/relavium-website-deploy.py rollback RELEASE_DIGEST
curl -fsSI https://relavium.ai/
```
