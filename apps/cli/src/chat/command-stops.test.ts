import { describe, expect, it } from 'vitest';

import { collectCommands, commandStop, stopProgramName, type StopFacts } from './command-stops.js';

/**
 * The hard stops of `auto`, a vector per row and per exception of the reference's tables
 * ([command-permissions.md](../../../../docs/reference/cli/command-permissions.md#the-hard-stops)), the wrapper grammar, and the rules of
 * "outside the project". POSIX paths: the file is skipped where `node:path` is not POSIX.
 */
const posix = process.platform !== 'win32';

const FACTS: StopFacts = {
  cwd: '/work/proj',
  workRoot: '/work/proj',
  authorisedRoots: ['/work/proj', '/data/extra'],
  tempDir: '/var/tmp/relavium-x',
};

const words = (line: string): readonly string[] => line.split(' ');

type Row = readonly [line: string, stop: ReturnType<typeof commandStop>];

function check(rows: readonly Row[], facts: StopFacts = FACTS): void {
  for (const [line, stop] of rows) expect(commandStop(words(line), facts), line).toBe(stop);
}

describe.skipIf(!posix)('the hard stops: stop_privilege', () => {
  it('stops on administrator programs whatever they wrap or are given', () => {
    check([
      ['sudo ls', 'privilege'],
      ['doas rm x', 'privilege'],
      ['su -c x', 'privilege'],
      ['pkexec x', 'privilege'],
      ['runas /user:x y', 'privilege'],
      ['chown a:b f', 'privilege'],
      ['chgrp g f', 'privilege'],
      ['setcap cap_net_bind_service+ep x', 'privilege'],
      ['icacls f /grant x', 'privilege'],
      ['reg add x', 'privilege'],
      ['schtasks /create x', 'privilege'],
      ['/usr/bin/sudo ls', 'privilege'],
      ['SUDO.EXE ls', 'privilege'],
      ['sudo.cmd ls', 'privilege'],
      ['sudo git push --force', 'privilege'],
    ]);
  });

  it('stops chmod, chattr and setfacl only for an operand outside the project', () => {
    check([
      ['chmod 755 f', undefined],
      ['chmod +x ./run.sh', undefined],
      ['chmod -R 755 /etc', 'privilege'],
      ['chmod 600 ~/.ssh/id_rsa', 'privilege'],
      ['chattr +i /x', 'privilege'],
      ['chattr +i f', undefined],
      ['setfacl -m u:a:r /etc/x', 'privilege'],
    ]);
  });
});

describe.skipIf(!posix)('the hard stops: stop_remote', () => {
  it('stops package publication, and reads a verb past an option value', () => {
    check([
      ['npm publish', 'remote'],
      ['pnpm publish --no-git-checks', 'remote'],
      ['yarn npm publish', 'remote'],
      ['bun publish', 'remote'],
      ['npm --otp 123 publish', 'remote'],
      ['pnpm --filter app publish', 'remote'],
      ['npm unpublish x', 'remote'],
      ['npm deprecate x msg', 'remote'],
      ['npm dist-tag add x@1 latest', 'remote'],
      ['npm owner add u x', 'remote'],
      ['npm test', undefined],
      ['npm install', undefined],
      ['npm run publish-docs', undefined],
      ['cargo publish', 'remote'],
      ['cargo +nightly publish', 'remote'],
      ['cargo yank --version 1.0.0 x', 'remote'],
      ['cargo build', undefined],
      ['gem push x.gem', 'remote'],
      ['gem yank x', 'remote'],
      ['twine upload dist/*', 'remote'],
      ['poetry publish', 'remote'],
      ['uv publish', 'remote'],
      ['dotnet nuget push x.nupkg', 'remote'],
      ['dotnet build', undefined],
      ['mvn deploy', 'remote'],
      ['mvn clean deploy', 'remote'],
      ['mvn deploy:deploy-file', 'remote'],
      ['mvn test', undefined],
      ['gradle publish', 'remote'],
      ['gradle :app:publish', 'remote'],
      ['gradle build', undefined],
      ['changeset publish', 'remote'],
      ['lerna publish', 'remote'],
      ['changeset version', undefined],
      ['semantic-release', 'remote'],
      ['release-it', 'remote'],
      ['np', 'remote'],
    ]);
  });

  it('stops a destructive or forced git push in any form, and lets a plain push run', () => {
    check([
      ['git push', undefined],
      ['git push origin main', undefined],
      ['git push --set-upstream origin b', undefined],
      ['git push origin main:main', undefined],
      ['git push -o ci.skip origin main', undefined],
      ['git push --force', 'remote'],
      ['git push -f origin b', 'remote'],
      ['git push -fu origin b', 'remote'],
      ['git push --force-with-lease', 'remote'],
      ['git push --force-with-lease=main:abc origin main', 'remote'],
      ['git push --force-if-includes', 'remote'],
      ['git push --forc origin b', 'remote'],
      ['git push -d origin b', 'remote'],
      ['git push --delete origin b', 'remote'],
      ['git push --mirror', 'remote'],
      ['git push --prune origin', 'remote'],
      ['git push origin +main', 'remote'],
      ['git push origin :old', 'remote'],
      ['git -C sub push --force', 'remote'],
      ['git -c user.name=x push -f', 'remote'],
      ['git --no-pager push origin :b', 'remote'],
    ]);
    const padded = ['git', 'push', ...Array<string>(500).fill('--no-verify'), '--force'];
    expect(commandStop(padded, FACTS)).toBe('remote');
  });

  it('stops a push or a remote engine of a container tool', () => {
    check([
      ['docker push img', 'remote'],
      ['docker image push img', 'remote'],
      ['podman push img', 'remote'],
      ['docker -H tcp://h:2375 ps', 'remote'],
      ['docker --host=tcp://h ps', 'remote'],
      ['docker --context prod ps', 'remote'],
      ['docker ps', undefined],
      ['docker build .', undefined],
    ]);
  });

  it('stops a command run on another machine, and not an interactive session', () => {
    check([
      ['ssh host', undefined],
      ['ssh -p 22 host', undefined],
      ['ssh host ls', 'remote'],
      ['ssh -p 22 -i key host ls', 'remote'],
      ['mosh host -- ls', 'remote'],
      ['mosh host', undefined],
    ]);
  });

  it('stops every verb of the cluster tools but the read ones, and an option before the verb they do not know', () => {
    check([
      ['kubectl get pods', undefined],
      ['kubectl describe pod x', undefined],
      ['kubectl logs x', undefined],
      ['kubectl --namespace a get pods', undefined],
      ['kubectl -n a get pods', undefined],
      ['kubectl delete pod x', 'remote'],
      ['kubectl -n a delete pod x', 'remote'],
      ['kubectl apply -f x.yaml', 'remote'],
      ['kubectl --as admin get pods', 'remote'],
      ['kubectl', undefined],
      ['helm list', undefined],
      ['helm template x y', undefined],
      ['helm install x y', 'remote'],
      ['helm --kube-context c upgrade x y', 'remote'],
      ['terraform plan', undefined],
      ['terraform fmt', undefined],
      ['terraform -chdir=infra plan', undefined],
      ['terraform apply', 'remote'],
      ['terraform -chdir=infra apply', 'remote'],
      ['tofu destroy', 'remote'],
      ['tofu init', undefined],
    ]);
  });

  it('stops the write verbs of the cloud and hosting CLIs and runs the reads', () => {
    check([
      ['aws s3 ls', undefined],
      ['aws s3 rm s3://b/k', 'remote'],
      ['aws sts get-caller-identity', undefined],
      ['aws --profile dev ec2 terminate-instances --instance-ids i-1', 'remote'],
      ['aws ec2 describe-instances', undefined],
      ['gcloud compute instances list', undefined],
      ['gcloud compute instances delete x', 'remote'],
      ['az group list', undefined],
      ['az group delete -n x', 'remote'],
      ['heroku logs', undefined],
      ['heroku config:set A=1', 'remote'],
      ['heroku run bash', 'remote'],
      ['vercel list', undefined],
      ['vercel', 'remote'],
      ['vercel --prod', 'remote'],
      ['vercel ./app', 'remote'],
      ['vercel --version', undefined],
      ['fly deploy', 'remote'],
      ['fly status', undefined],
      ['wrangler deploy', 'remote'],
      ['firebase deploy', 'remote'],
      ['netlify deploy', 'remote'],
      ['pulumi up', 'remote'],
      ['pulumi preview', undefined],
      ['cdk deploy', 'remote'],
      ['eksctl delete cluster x', 'remote'],
      ['gsutil rm gs://b/o', 'remote'],
      ['gsutil ls gs://b', undefined],
    ]);
  });

  it('stops the writes of gh and runs the rest', () => {
    check([
      ['gh release create v1', 'remote'],
      ['gh release delete v1', 'remote'],
      ['gh release list', undefined],
      ['gh repo delete x', 'remote'],
      ['gh repo view x', undefined],
      ['gh pr merge 1', 'remote'],
      ['gh pr create', undefined],
      ['gh -R o/r pr merge 1', 'remote'],
      ['gh secret set X', 'remote'],
      ['gh variable list', 'remote'],
      ['gh gist create f', 'remote'],
      ['gh workflow run x', 'remote'],
      ['gh issue comment 1 -b x', undefined],
      ['gh api repos/o/r', undefined],
      ['gh api --method GET repos/o/r', undefined],
      ['gh api -X POST repos/o/r/issues', 'remote'],
      ['gh api -f a=b repos/o/r', 'remote'],
      ['gh api --input f repos/o/r', 'remote'],
    ]);
  });

  it('stops a copy to another machine by an operand of the form host:path', () => {
    check([
      ['scp x host:/p', 'remote'],
      ['scp host:/p x', 'remote'],
      ['scp x user@host:p', 'remote'],
      ['scp -P 22 x host:/p', 'remote'],
      ['scp x y', undefined],
      ['scp C:\\x y', undefined],
      ['sftp user@host:path', 'remote'],
      ['sftp user@host', undefined],
      ['rsync -av src host:/dst', 'remote'],
      ['rsync rsync://h/m x', 'remote'],
      ['rsync -av src dest', undefined],
      ['rsync -e ssh a b', undefined],
    ]);
  });
});

describe.skipIf(!posix)('the hard stops: stop_outside', () => {
  it('stops a removal with an operand outside, and counts the root and its ancestors as outside for it', () => {
    check([
      ['rm /tmp/x', undefined],
      ['rm /var/tmp/relavium-x/f', undefined],
      ['rm /tmp', 'outside'],
      ['rm -rf /var/tmp/relavium-x', 'outside'],
      ['rm -rf /etc/x', 'outside'],
      ['rm -rf src', undefined],
      ['rm -rf ./build', undefined],
      ['rm -rf src/../build', undefined],
      ['rm -rf .', 'outside'],
      ['rm -rf ..', 'outside'],
      ['rm -rf /', 'outside'],
      ['rm -rf /work/proj', 'outside'],
      ['rm -rf src/..', 'outside'],
      ['rm -rf ~/x', 'outside'],
      ['rm -rf ~', 'outside'],
      ['rm /work/proj-other/x', 'outside'],
      ['rm /data/extra/y', undefined],
      ['rm -rf /data/extra', 'outside'],
      ['rm -- -weird', undefined],
      ['rmdir ../x', 'outside'],
      ['shred -n 3 /etc/x', 'outside'],
      ['shred -n 3 f', undefined],
      ['shred --random-source=/dev/urandom f', 'outside'],
      ['shred --random-source=rand.bin f', undefined],
      ['truncate -r /etc/hosts f', 'outside'],
      ['truncate -r ref.txt f', undefined],
      ['truncate -s 0 /etc/x', 'outside'],
      ['truncate -s 0 f', undefined],
    ]);
  });

  it('resolves against the pinned working directory, or the work root when none is pinned', () => {
    const sub: StopFacts = { ...FACTS, cwd: '/work/proj/sub' };
    check(
      [
        ['rm ../x', undefined],
        ['rm ../../x', 'outside'],
        ['rm -rf ..', 'outside'],
      ],
      sub,
    );
    const unpinned: StopFacts = { ...FACTS, cwd: '' };
    check(
      [
        ['rm x', undefined],
        ['rm ../x', 'outside'],
      ],
      unpinned,
    );
  });

  it('stops find -delete from a start point outside, and the implicit one counts as the working directory', () => {
    check([
      ['find src -name x -delete', undefined],
      ['find /etc -delete', 'outside'],
      ['find . -name x -delete', 'outside'],
      ['find -delete', 'outside'],
      ['find . -name x', undefined],
      ['find /etc -name x', undefined],
      ['find -L /etc -delete', 'outside'],
    ]);
  });

  it('stops a move whose source or destination is outside, and takes a destination root as inside', () => {
    check([
      ['mv a b', undefined],
      ['mv dist/a.js .', undefined],
      ['mv /etc/x .', 'outside'],
      ['mv a /etc/', 'outside'],
      ['mv -t /etc a', 'outside'],
      ['mv --target-directory=/etc a', 'outside'],
      ['mv src ../x', 'outside'],
      ['mv . x', 'outside'],
      ['mv a /tmp/b', undefined],
      // The last operand is the destination, also when it is the only one.
      ['mv a', undefined],
      ['mv ../x', 'outside'],
      ['mv -b /etc/x', 'outside'],
    ]);
  });

  it('stops a copy whose destination is outside, and not one that only reads outside', () => {
    check([
      ['cp /etc/hosts x', undefined],
      ['cp x /etc/', 'outside'],
      ['cp -t /etc x', 'outside'],
      ['cp -r a b', undefined],
      ['cp /tmp/x .', undefined],
      ['cp a /tmp/b', undefined],
      ['install -m 755 x /usr/local/bin/x', 'outside'],
      ['install -m 755 x bin/x', undefined],
      ['install -d /usr/x', 'outside'],
      ['install -d /usr/x local', 'outside'],
      ['install -d local /usr/x', 'outside'],
      ['install -d a b', undefined],
      ['rsync -a src /etc/', 'outside'],
      ['rsync -a src dest', undefined],
      ['robocopy src /etc /MIR', 'outside'],
      ['robocopy src dst /MIR /R:3', undefined],
      ['ln -s x /etc/link', 'outside'],
      ['ln -s /etc/x link', undefined],
      ['ln -s a', undefined],
      ['ln ..', 'outside'],
    ]);
  });

  it('stops writes by dd, tee and sed -i, and fetches that write outside', () => {
    check([
      ['dd if=/dev/zero of=/etc/x', 'outside'],
      ['dd if=a of=b', undefined],
      ['tee /etc/x', 'outside'],
      ['tee -a log.txt', undefined],
      ['tee', undefined],
      ['sed -i s/a/b/ /etc/x', 'outside'],
      ['sed -i s/a/b/ f', undefined],
      ['sed s/a/b/ /etc/x', undefined],
      ['sed --in-place=.bak s/a/b/ /etc/x', 'outside'],
      ['sed -i -e s/a/b/ /etc/x', 'outside'],
      ['sed -ni p /etc/x', 'outside'],
      ['curl -o /etc/x http://h', 'outside'],
      ['curl -o x http://h', undefined],
      ['curl -O http://h/f', undefined],
      ['curl -sSo /etc/x http://h', 'outside'],
      ['curl --output=/etc/x http://h', 'outside'],
      ['wget -O /etc/x http://h', 'outside'],
      ['wget -P /etc http://h', 'outside'],
      ['wget -O - http://h', undefined],
      ['wget http://h', undefined],
      ['curl --output /etc/x http://h', 'outside'],
      ['curl --output x http://h', undefined],
      ['wget --output-document /etc/x http://h', 'outside'],
      ['wget --directory-prefix /etc http://h', 'outside'],
      ['wget --directory-prefix out http://h', undefined],
    ]);
  });

  it('stops an extraction into a directory outside, in every spelling of tar', () => {
    check([
      ['tar xzf a.tgz -C /', 'outside'],
      ['tar -xzf a.tgz -C /etc', 'outside'],
      ['tar -C /etc -xzf a.tgz', 'outside'],
      ['tar --extract --directory=/etc -f a.tar', 'outside'],
      ['tar xCf /etc a.tar', 'outside'],
      ['tar -xzf a.tgz', undefined],
      ['tar xzf x -C .', undefined],
      ['tar czf out.tgz src', undefined],
      ['tar cf a.tar -C /etc .', undefined],
      ['unzip a.zip -d /etc', 'outside'],
      ['unzip -d/etc a.zip', 'outside'],
      ['unzip a.zip -d out', undefined],
      ['unzip a.zip', undefined],
    ]);
  });

  it('stops a global package change, in every tool that has one', () => {
    check([
      ['npm i -g x', 'outside'],
      ['npm install --global x', 'outside'],
      ['npm -g install x', 'outside'],
      ['npm install --location=global x', 'outside'],
      ['pnpm add -g x', 'outside'],
      ['bun add -g x', 'outside'],
      ['npm remove -g x', 'outside'],
      ['npm update -g', 'outside'],
      ['yarn global add x', 'outside'],
      ['yarn global', undefined],
      ['bun config set x y', undefined],
      ['npm install x', undefined],
      ['npm i -D x', undefined],
      ['npm -g ls', undefined],
      ['brew install x', 'outside'],
      ['cargo install x', 'outside'],
      ['go install x@latest', 'outside'],
      ['gem install x', 'outside'],
      ['pipx install x', 'outside'],
      ['uv tool install x', 'outside'],
      ['uv pip install x', undefined],
      ['cargo build', undefined],
      ['go build ./...', undefined],
      ['brew list', undefined],
    ]);
  });

  it('stops what changes the whole machine, never by a path', () => {
    check([
      ['killall node', 'outside'],
      ['pkill -f x', 'outside'],
      ['pkill', undefined],
      ['pkill -u me', 'outside'],
      ['killall -u me', 'outside'],
      ['pkill -l', undefined],
      ['kill 123', undefined],
      ['kill -9 123', undefined],
      ['kill -9 -1', 'outside'],
      ['kill 0', 'outside'],
      ['kill -TERM -1', 'outside'],
      ['kill -1', undefined],
      ['kill -1 1234', undefined],
      ['kill -1 -1', 'outside'],
      ['kill -- -1', 'outside'],
      ['kill -HUP 1234', undefined],
      ['kill -s KILL -1', 'outside'],
      ['git config --global user.name x', 'outside'],
      ['git -C . config --global x y', 'outside'],
      ['git config --system x y', 'outside'],
      ['git config --glo x y', 'outside'],
      ['git config --sy x y', 'outside'],
      ['git config --g x', undefined],
      ['git config --s x', undefined],
      ['git config user.name x', undefined],
      ['npm config set x y', 'outside'],
      ['pnpm config delete x', 'outside'],
      ['yarn config set x y', 'outside'],
      ['npm config get x', undefined],
      ['crontab -e', 'outside'],
      ['launchctl load x.plist', 'outside'],
      ['launchctl bootstrap gui/501 x.plist', 'outside'],
      ['launchctl list', undefined],
      ['systemctl enable x', 'outside'],
      ['systemctl status x', undefined],
      ['systemctl --user status x', 'outside'],
    ]);
  });
});

describe.skipIf(!posix)('the hard stops: stop_discard', () => {
  it('stops what throws uncommitted work away, and lets the recoverable forms run', () => {
    check([
      ['git reset --hard', 'discard'],
      ['git reset --hard HEAD~1', 'discard'],
      ['git reset --soft HEAD~1', undefined],
      ['git reset HEAD f', undefined],
      ['git clean -fd', 'discard'],
      ['git clean -fdx', 'discard'],
      ['git clean --force', 'discard'],
      ['git clean -n', undefined],
      ['git clean -nfd', undefined],
      ['git clean --dry-run -f', undefined],
      ['git clean -d', undefined],
      ['git checkout -- f', 'discard'],
      ['git checkout .', 'discard'],
      ['git checkout -f main', 'discard'],
      ['git checkout --force main', 'discard'],
      ['git checkout -p', 'discard'],
      ['git checkout main', undefined],
      ['git checkout -b new', undefined],
      ['git checkout abc123', undefined],
      ['git restore f', 'discard'],
      ['git restore --staged f', undefined],
      ['git restore -S f', undefined],
      ['git restore --staged --worktree f', 'discard'],
      ['git restore -S -W f', 'discard'],
      ['git restore --source=HEAD~1 f', 'discard'],
      ['git switch main', undefined],
      ['git switch --discard-changes main', 'discard'],
      ['git switch -f x', 'discard'],
      ['git stash drop', 'discard'],
      ['git stash clear', 'discard'],
      ['git stash pop', undefined],
      ['git stash', undefined],
      ['git reflog expire --all', 'discard'],
      ['git reflog delete x', 'discard'],
      ['git reflog', undefined],
      ['git gc --prune=now', 'discard'],
      ['git gc', undefined],
      ['git branch -D x', undefined],
      ['git commit -m message', undefined],
      ['git -C sub reset --hard', 'discard'],
      ['git --no-pager reset --hard', 'discard'],
      ['git -c x=y clean -fd', 'discard'],
    ]);
  });
});

describe.skipIf(!posix)('the order of the stops, and what no stop is', () => {
  it('names the strongest stop when several match', () => {
    expect(commandStop(['sudo', 'git', 'push', '--force'], FACTS)).toBe('privilege');
    expect(commandStop(['rm', '-rf', '/etc/x'], FACTS)).toBe('outside');
    expect(commandStop(['git', '-C', '.', 'config', '--global', 'x', 'y'], FACTS)).toBe('outside');
    // A line that carries several stops names the strongest, whichever command comes first.
    const exec = (...command: string[]): string[] => ['-exec', ...command, ';'];
    const find = (...commands: string[][]): string[] => ['find', '.', ...commands.flat()];
    const push = exec('git', 'push', '-f');
    const outside = exec('rm', '/etc/x');
    const discard = exec('git', 'reset', '--hard');
    const privilege = exec('sudo', 'ls');
    for (const [commands, expected] of [
      [[push, discard], 'remote'],
      [[discard, push], 'remote'],
      [[outside, discard], 'outside'],
      [[discard, outside], 'outside'],
      [[push, outside], 'remote'],
      [[outside, push], 'remote'],
      [[push, privilege], 'privilege'],
      [[privilege, push], 'privilege'],
      [[discard, outside, push, privilege], 'privilege'],
    ] as const)
      expect(commandStop(find(...commands), FACTS), JSON.stringify(commands)).toBe(expected);
  });

  it('is no stop for the commands a person runs all day', () => {
    check([
      ['npm test', undefined],
      ['pnpm test', undefined],
      ['pnpm run lint', undefined],
      ['npm run build', undefined],
      ['cargo test --workspace', undefined],
      ['git status', undefined],
      ['git diff', undefined],
      ['git add .', undefined],
      ['git commit -m fix', undefined],
      ['git log --oneline', undefined],
      ['git pull', undefined],
      ['git fetch', undefined],
      ['git branch -D feature', undefined],
      ['ls -la', undefined],
      ['cat a.txt', undefined],
      ['node build.js', undefined],
      ['python -m pytest', undefined],
      ['make test', undefined],
      ['docker compose up', undefined],
      ['curl http://example.com', undefined],
    ]);
  });

  it('reads a command with no program as no stop', () => {
    expect(commandStop([], FACTS)).toBeUndefined();
    expect(commandStop([''], FACTS)).toBeUndefined();
  });
});

describe.skipIf(!posix)('wrappers and launchers: the stop is the innermost command’s', () => {
  it('unwraps assignments, env, nohup, nice, time, timeout, stdbuf, command, exec, watch and busybox', () => {
    check([
      ['env CI=1 npm publish', 'remote'],
      ['FOO=1 npm publish', 'remote'],
      ['FOO=1 BAR=2 git push --force', 'remote'],
      ['env -i FOO=1 npm publish', 'remote'],
      ['env -u HOME npm publish', 'remote'],
      ['env -C sub npm publish', 'remote'],
      ['env sudo ls', 'privilege'],
      ['nohup npm publish', 'remote'],
      ['nice -n 5 git reset --hard', 'discard'],
      ['nice -10 git reset --hard', 'discard'],
      ['time -p npm publish', 'remote'],
      ['timeout 5 git push --force', 'remote'],
      ['timeout --signal KILL 5 git push -f', 'remote'],
      ['timeout -k 3 5s npm publish', 'remote'],
      ['stdbuf -oL git push --force', 'remote'],
      ['stdbuf -o L npm publish', 'remote'],
      ['command npm publish', 'remote'],
      ['exec npm publish', 'remote'],
      ['exec -a x npm publish', 'remote'],
      ['watch -n 5 git push -f', 'remote'],
      ['busybox rm -rf /etc/x', 'outside'],
      ['toybox rm /etc/x', 'outside'],
      ['command -v npm', undefined],
      ['env', undefined],
      ['time', undefined],
    ]);
  });

  it('unwraps the package launchers', () => {
    check([
      ['npx np', 'remote'],
      ['npx --yes semantic-release', 'remote'],
      ['npx -p some-pkg np', 'remote'],
      ['npx np@latest', 'remote'],
      ['npx @scope/np@1.2.3', 'remote'],
      ['bunx np', 'remote'],
      ['pnpx np', 'remote'],
      ['uvx twine upload dist/x', 'remote'],
      ['pnpm exec npm publish', 'remote'],
      ['pnpm dlx np', 'remote'],
      ['yarn exec npm publish', 'remote'],
      ['yarn dlx np', 'remote'],
      ['npm exec -- npm publish', 'remote'],
      ['npm exe -- npm publish', 'remote'],
      ['npm x -- npm publish', 'remote'],
      ['bun x np', 'remote'],
      ['pipx run twine upload x', 'remote'],
      ['uv run twine upload x', 'remote'],
      ['uv tool run twine upload x', 'remote'],
      ['bundle exec gem push x', 'remote'],
      ['npx prettier --write .', undefined],
      ['pnpm exec vitest run', undefined],
    ]);
  });

  it('reads gradlew and mvnw as gradle and mvn', () => {
    check([
      ['./gradlew publish', 'remote'],
      ['gradlew.bat publish', 'remote'],
      ['./mvnw deploy', 'remote'],
      ['./gradlew build', undefined],
    ]);
    expect(stopProgramName('./gradlew')).toBe('gradle');
    expect(stopProgramName('mvnw.cmd')).toBe('mvn');
  });

  it('unwraps xargs and find -exec / -execdir / -ok / -okdir', () => {
    check([
      ['xargs rm -rf /etc/x', 'outside'],
      ['xargs -0 -n 1 git push --force', 'remote'],
      ['xargs -I {} rm {}', undefined],
      ['find . -exec git push -f ;', 'remote'],
      ['find src -execdir rm -rf /etc/x ;', 'outside'],
      ['find src -ok npm publish ;', 'remote'],
      ['find src -okdir npm publish +', 'remote'],
      ['find src -name x -exec echo {} ;', undefined],
    ]);
  });

  it('stops when a wrapper exceeds the four-level reading budget', () => {
    check([
      ['env env env env npm publish', 'remote'],
      ['env env env env env npm publish', 'outside'],
    ]);
  });

  it('reads the outer program only where the grammar cannot finish the form', () => {
    check([
      ['env -S npm publish', undefined],
      ['timeout --weird 5 npm publish', undefined],
      ['npx -c npm publish', undefined],
      ['nice -x 5 npm publish', undefined],
    ]);
  });

  it('is bounded: a line of many nested commands is read up to a limit, never without one', () => {
    const exec = Array.from({ length: 200 }, () => ['-exec', 'echo', ';']).flat();
    const line = ['find', '.', ...exec, '-exec', 'npm', 'publish', ';'];
    expect(collectCommands(line).length).toBeLessThanOrEqual(32);
    expect(() => commandStop(line, FACTS)).not.toThrow();
  });

  it('keeps every command of a line in view, the outer ones too', () => {
    expect(collectCommands(['env', 'CI=1', 'npm', 'publish']).map((layer) => layer[0])).toEqual([
      'env',
      'npm',
    ]);
    expect(commandStop(['find', '/etc', '-delete', '-exec', 'echo', ';'], FACTS)).toBe('outside');
  });
});

describe.skipIf(!posix)('find -exec reads the command against what find matches', () => {
  it('replaces `{}` by a child of each start point, so a command on matches outside the project is outside', () => {
    check([
      ['find /etc -exec rm {} ;', 'outside'],
      ['find /etc -execdir rm {} +', 'outside'],
      ['find .. -name *.orig -exec rm {} ;', 'outside'],
      ['find /home/me/other -name *.log -exec rm -rf {} +', 'outside'],
      ['find /work/proj/../other -type f -exec sed -i s/a/b/ {} +', 'outside'],
      ['find /usr/local -exec chmod 777 {} +', 'privilege'],
      ['find . /etc -exec rm {} ;', 'outside'],
      ['find ~ -name x -ok rm {} ;', 'outside'],
      ['find . -exec mv {} /etc/ ;', 'outside'],
      ['find . -exec cp x{}y /etc/ ;', 'outside'],
    ]);
  });

  it('leaves a command on matches inside the project alone, when the expression leaves the start point out', () => {
    check([
      ['find . -name x -exec rm {} ;', undefined],
      ['find src -execdir rm {} +', undefined],
      ['find . -mindepth 1 -exec rm -rf {} +', undefined],
      ['find . -type f -exec rm {} +', undefined],
      ['find /work/proj -name unrelated -exec rm -rf {} +', undefined],
      ['find /etc -exec echo {} ;', undefined],
      ['find /etc -name x -exec grep y {} ;', undefined],
      ['find . -name x -exec echo {} ; -exec rm {} ;', undefined],
    ]);
  });

  it('reads the robocopy switches in either case on Windows, where they are case-insensitive', () => {
    check(
      [
        ['robocopy /mir src ../other', 'outside'],
        ['robocopy /MIR /e src ../other', 'outside'],
        ['robocopy /mir /r:3 src dst', undefined],
      ],
      { ...FACTS, platform: 'win32' },
    );
  });

  it('reads the start point named with -f or after `--`, and not the working directory it would otherwise default to', () => {
    check([
      ['find -f /etc -name x -exec rm {} ;', 'outside'],
      ['find -- /etc -name x -exec rm {} ;', 'outside'],
      ['find -H -- /etc -name x -exec rm {} ;', 'outside'],
      ['find -f src -name x -exec rm {} ;', undefined],
      ['find -- src -name x -exec rm {} ;', undefined],
    ]);
  });

  it('reads the start point itself as a match, so removing the project root through find is outside', () => {
    check([
      ['find /work/proj -exec rm -rf {} +', 'outside'],
      ['find /work/proj/ -exec rm {} +', 'outside'],
      ['find /work/proj -maxdepth 0 -exec rm -rf {} ;', 'outside'],
      ['find /work/proj -maxdepth 0 -execdir rm -rf {} ;', 'outside'],
      ['find /data/extra -exec rm {} +', 'outside'],
      ['find /tmp -maxdepth 0 -exec rm -rf {} ;', 'outside'],
      ['find . -exec rm -rf {} +', 'outside'],
      ['find . -type d -exec rm -rf {} +', 'outside'],
      ['find . -mtime +7 -exec rm -rf {} +', 'outside'],
      ['find . -mindepth 0 -exec rm -rf {} +', 'outside'],
      ['find . -name x -o -exec rm -rf {} +', 'outside'],
      ['find /work/proj -name proj -exec rm -rf {} +', 'outside'],
      ['find /work/proj -iname PROJ -exec rm -rf {} +', 'outside'],
      ['find /work/proj -path /work/proj -exec rm -rf {} +', 'outside'],
      ['find /work/proj -name p* -exec rm -rf {} +', 'outside'],
      ['find ./ -name . -exec rm -rf {} +', 'outside'],
      ['find . -exec echo {} ; -exec rm {} ;', 'outside'],
      ['find . -maxdepth 1 -exec mv {} /work/proj/x ;', 'outside'],
    ]);
  });

  it('reads a command without `{}` as it is, and every -exec of the line', () => {
    check([
      ['find . -exec rm -rf /etc/x ;', 'outside'],
      ['find /etc -exec echo {} ; -exec rm {} ;', 'outside'],
    ]);
  });

  it('ends the command at `;`, or at a `+` that follows `{}`: a `+` anywhere else is one of its arguments', () => {
    check([
      ['find . -maxdepth 0 -exec rm -rf + /home/me/other ;', 'outside'],
      ['find . -maxdepth 0 -exec rsync -a + src host:/x ;', 'remote'],
      ['find . -maxdepth 0 -exec git clean -d + -f . ;', 'discard'],
      ['find . -name a -exec sed -i s/a/b/ x{} + /home/me/x ;', 'outside'],
      ['find . -name a -exec rm {} + -exec echo ok ;', undefined],
    ]);
  });

  it('runs -execdir and -okdir in the directory of each match: a start point outside the project moves every operand there', () => {
    check([
      ['find /home/me/other -mindepth 1 -execdir rm -f keep.txt ;', 'outside'],
      ['find .. -maxdepth 1 -name other -execdir rm -rf other ;', 'outside'],
      ['find /home/me/other -okdir rm keep.txt ;', 'outside'],
      ['find src -execdir rm -f keep.txt ;', undefined],
      ['find . -name x -execdir rm -f keep.txt ;', undefined],
      ['find . -name x -execdir mv {} /home/me/x ;', 'outside'],
    ]);
  });

  it('reads the leading options of find before its start points: `--`, `-d`, and the BSD `-f <path>`', () => {
    check([
      ['find -- /home/me/other -exec rm -rf {} +', 'outside'],
      ['find -d /home/me/other -exec rm -rf {} +', 'outside'],
      ['find -f /home/me/other . -exec rm -rf {} +', 'outside'],
      ['find -f /home/me/other src -delete', 'outside'],
      ['find -d src -name x -delete', undefined],
      ['find -H src -name x -exec rm {} +', undefined],
    ]);
  });
});

describe.skipIf(!posix)('a wrapper that changes directory runs its command there', () => {
  it('is an outside stop when the directory is outside the project, whatever the command', () => {
    check([
      ['env -C /etc ls', 'outside'],
      ['env -C .. ls', 'outside'],
      ['env --chdir=/etc ls', 'outside'],
      ['env --chdir /etc ls', 'outside'],
      ['env -C/etc ls', 'outside'],
      ['env -C ~ ls', 'outside'],
      ['env A=b -C /etc ls', 'outside'],
      ['pnpm -C /etc exec ls', 'outside'],
      ['pnpm --dir /etc exec ls', 'outside'],
      ['pnpm --dir=/etc dlx ls', 'outside'],
      ['uv run --directory /etc ls', 'outside'],
      ['uvx --directory /etc ls', 'outside'],
      ['env -C sub env -C /etc ls', 'outside'],
    ]);
  });

  it('reads the command against the new directory when it is inside the project', () => {
    check([
      ['env -C sub ls', undefined],
      ['env -C sub rm -rf x', undefined],
      ['env -C sub rm -rf ..', 'outside'],
      ['env -C /work/proj/sub rm -rf ../..', 'outside'],
      ['env -C /work/proj/sub rm -rf ..', 'outside'],
      ['env -C /tmp/x ls', undefined],
      ['pnpm -C sub exec rm x', undefined],
      ['pnpm -C sub exec rm -rf ../..', 'outside'],
      ['uv run --directory sub ls', undefined],
    ]);
  });

  it('resolves the command against the directory the wrapper moved to, not the one the line started in', () => {
    const inSub: StopFacts = { ...FACTS, cwd: '/work/proj/sub' };
    check(
      [
        ['rm -rf .', undefined],
        ['env -C .. rm -rf .', 'outside'],
        ['env -C .. ls', undefined],
        ['pnpm -C .. exec rm -rf .', 'outside'],
      ],
      inSub,
    );
  });
});

describe.skipIf(!posix)('a line with more commands than are read is a stop', () => {
  it('stops a padded find -exec at least as outside, so a stronger stop it hides is still a stop', () => {
    const exec = Array.from({ length: 200 }, () => ['-exec', 'echo', ';']).flat();
    expect(commandStop(['find', '.', ...exec, '-exec', 'npm', 'publish', ';'], FACTS)).toBe(
      'outside',
    );
    expect(commandStop(['find', '.', ...exec, '-exec', 'sudo', 'ls', ';'], FACTS)).toBe('outside');
  });

  it('still finds a stop at the last command it reads', () => {
    const exec = Array.from({ length: 30 }, () => ['-exec', 'echo', ';']).flat();
    expect(commandStop(['find', '.', ...exec, '-exec', 'npm', 'publish', ';'], FACTS)).toBe(
      'remote',
    );
    expect(commandStop(['find', '.', ...exec, '-exec', 'sudo', 'ls', ';'], FACTS)).toBe(
      'privilege',
    );
  });

  it('does not stop a line that fills the limit exactly', () => {
    const exec = Array.from({ length: 31 }, () => ['-exec', 'echo', ';']).flat();
    expect(commandStop(['find', '.', ...exec], FACTS)).toBeUndefined();
    const over = Array.from({ length: 32 }, () => ['-exec', 'echo', ';']).flat();
    expect(commandStop(['find', '.', ...over], FACTS)).toBe('outside');
  });
});

describe.skipIf(!posix)('delta gaps found by mutation (round 2, test quality)', () => {
  it('every device that drops output is no outside destination, and only as a destination', () => {
    check([
      ['tee /dev/stdout', undefined],
      ['tee /dev/tty', undefined],
      ['rm /dev/tty', 'outside'],
    ]);
  });

  it('reads every `{}` of an -exec command, not only the first (the backup idiom)', () => {
    check([
      ['find /etc -name x -exec cp {} {}.bak ;', 'outside'],
      ['find . -name x -exec cp {} {}.bak ;', undefined],
    ]);
  });

  it('a value letter swallows the word after it, so a workspace named like a verb is no publication', () => {
    check([
      ['npm -w pub install', undefined],
      ['pnpm -F publish build', undefined],
      ['pnpm -C publish build', undefined],
    ]);
  });

  it('reads nested relative directory changes against the one before them', () => {
    check([['env -C sub env -C .. ls', undefined]]);
  });
});

describe.skipIf(!posix)('options are read as the programs read them', () => {
  it('finds a publication behind a workspace form, an option and its value, or an npm abbreviation', () => {
    check([
      ['yarn workspace @a/b npm publish', 'remote'],
      ['yarn workspaces foreach --all npm publish', 'remote'],
      ['npm --loglevel verbose --otp 1 --tag next publish', 'remote'],
      ['pnpm -w publish', 'remote'],
      ['pnpm -F app publish', 'remote'],
      ['npm -w pkg publish', 'remote'],
      ['npm dist-tags add x@1 latest', 'remote'],
      ['npm author add u x', 'remote'],
      ['npm pub', 'remote'],
      ['npm publi', 'remote'],
      ['npm unpubl x', 'remote'],
      ['npm depr x m', 'remote'],
      ['npm own add u x', 'remote'],
      ['pnpm pub', undefined],
      ['npm pu', undefined],
      ['npm install left-pad', undefined],
      ['yarn workspace @a/b run build', undefined],
    ]);
  });

  it('counts the short context options of the container tools before the verb only', () => {
    check([
      ['docker -c prod ps', 'remote'],
      ['podman --connection prod ps', 'remote'],
      ['podman -r ps', 'remote'],
      ['podman --remote ps', 'remote'],
      ['podman --url ssh://h ps', 'remote'],
      ['docker run -c 512 img', undefined],
      ['docker ps', undefined],
    ]);
  });

  it('reads the flags of the cluster tools that take no value before the verb, and stops a flag it does not know', () => {
    check([
      ['kubectl --debug get pods', undefined],
      ['kubectl --help get pods', undefined],
      ['kubectl -h get pods', undefined],
      ['kubectl --version get pods', undefined],
      ['helm --debug list', undefined],
      ['kubectl --as-user x get pods', 'remote'],
      ['kubectl --debug delete pod x', 'remote'],
    ]);
  });

  it('takes a value only for the letters a program takes a value for', () => {
    check([
      ['rsync -i /etc/x', 'outside'],
      ['scp -T host:path', 'remote'],
      ['scp -s host:path', 'remote'],
      ['tar -Zxf a.Z -C /etc', 'outside'],
    ]);
  });

  it('is no stop for output dropped on a device, and one for anything else that is outside', () => {
    check([
      ['curl -s -o /dev/null http://h', undefined],
      ['wget -O /dev/null http://h', undefined],
      ['tee /dev/null', undefined],
      ['tee /dev/stderr', undefined],
      ['cp a /dev/null', undefined],
      ['rm /dev/null', 'outside'],
      ['curl -o /dev/nullx http://h', 'outside'],
      ['curl -o /dev/sda http://h', 'outside'],
    ]);
  });

  it('reads the empty suffix of the BSD sed -i as a suffix, not as a file', () => {
    const darwin: StopFacts = { ...FACTS, platform: 'darwin' };
    const sed = (...argv: readonly string[]): ReturnType<typeof commandStop> =>
      commandStop(['sed', ...argv], darwin);
    expect(sed('-i', '', '/re/d', 'f')).toBeUndefined();
    expect(sed('-i', '', 's/a/b/', '/etc/x')).toBe('outside');
    expect(sed('-i.bak', 's/a/b/', 'f')).toBeUndefined();
    expect(sed('-i', 's/a/b/', '/etc/x')).toBe('outside');
  });

  it('reads a long option by any unique prefix of three characters, and the config options by four', () => {
    check([
      ['git clean --f', 'discard'],
      ['git restore --staged --w f', 'discard'],
      ['git restore --staged f', undefined],
      ['git config --g x', undefined],
      ['git config --glo x', 'outside'],
    ]);
  });
});

describe.skipIf(!posix)('removing a parent of a project that sits in a temporary folder', () => {
  // A clone made under the system temporary directory has parents that are themselves under it. The temporary directory counts as
  // inside for what is written there, but removing a PARENT takes the project with it, whatever the parent's own place.
  const underTemp: StopFacts = {
    cwd: '/var/tmp/relavium-x/clone/repo',
    workRoot: '/var/tmp/relavium-x/clone/repo',
    authorisedRoots: ['/var/tmp/relavium-x/clone/repo'],
    tempDir: '/var/tmp/relavium-x',
  };
  const underTmp: StopFacts = {
    cwd: '/tmp/a/proj',
    workRoot: '/tmp/a/proj',
    authorisedRoots: ['/tmp/a/proj'],
    tempDir: undefined,
  };

  it('stops on the parents of the project, and on moving them away', () => {
    check(
      [
        ['rm -rf ..', 'outside'],
        ['rm -rf ../..', 'outside'],
        ['rm -rf /var/tmp/relavium-x/clone', 'outside'],
        ['find .. -delete', 'outside'],
        ['mv .. /var/tmp/relavium-x/z', 'outside'],
        ['rmdir ..', 'outside'],
        ['shred -u ..', 'outside'],
      ],
      underTemp,
    );
    check(
      [
        ['rm -rf ..', 'outside'],
        ['rm -r /tmp/a', 'outside'],
        ['rm -rf /tmp/a/proj', 'outside'],
        ['mv .. /tmp/z', 'outside'],
      ],
      underTmp,
    );
  });

  it('does not stop on what is below the project, or on a sibling written to the temporary directory', () => {
    check(
      [
        ['rm -rf build', undefined],
        ['rm -rf ./dist/x', undefined],
        ['rm -rf ../sibling', undefined],
        ['cp a /var/tmp/relavium-x/b', undefined],
      ],
      underTemp,
    );
  });

  it('control: a project outside the temporary folder has the same answers for its parents', () => {
    check([['rm -rf ..', 'outside']], {
      cwd: '/work/proj',
      workRoot: '/work/proj',
      authorisedRoots: ['/work/proj'],
      tempDir: '/var/tmp/relavium-x',
    });
  });
});

describe.skipIf(!posix)(
  'containers: the remote options are the engine’s only before the verb',
  () => {
    it('does not stop on a container’s own `-H`, `--host` or `--context`', () => {
      check([
        ['docker run --rm -it node:20 npx vite --host', undefined],
        ['docker compose exec db psql --host localhost -U postgres', undefined],
        ['docker run --rm curlimages/curl curl -H Accept:json http://h', undefined],
        ['docker run --rm img grep -H foo f', undefined],
      ]);
    });

    it('stops on the engine’s remote options before the verb', () => {
      check([
        ['docker -H tcp://x ps', 'remote'],
        ['docker --host tcp://x ps', 'remote'],
        ['docker --context prod ps', 'remote'],
        ['podman --remote ps', 'remote'],
      ]);
    });

    it('stops on every form of a push, compose’s value options and `--push` included', () => {
      check([
        ['docker push img', 'remote'],
        ['docker compose push', 'remote'],
        ['docker compose -f docker-compose.prod.yml push', 'remote'],
        ['docker compose --profile prod push', 'remote'],
        ['docker compose --project-directory d -p name push', 'remote'],
        ['docker buildx build --push -t r/x .', 'remote'],
        ['docker build --push -t r/x .', 'remote'],
        ['docker compose -f docker-compose.prod.yml up', undefined],
        ['docker buildx build -t r/x .', undefined],
      ]);
    });
  },
);

describe.skipIf(!posix)('launcher spellings and package manager lines', () => {
  it('reads npm’s `x` and `exe`, bun’s `x`, pnpm’s `-w` and uv’s own options before `run`', () => {
    check([
      ['npm x np', 'remote'],
      ['npm exe np', 'remote'],
      ['npm x semantic-release', 'remote'],
      ['bun x semantic-release', 'remote'],
      ['pnpm -w exec rm -rf /home/me/x', 'outside'],
      ['uv --directory /home/me/other run rm -rf build', 'outside'],
      ['uv -q run npm publish', 'remote'],
      ['uv --offline run rm -rf /home/me/x', 'outside'],
      ['uv --directory sub run ls', undefined],
    ]);
  });

  it('stops on a release tool the project’s own package manager runs', () => {
    check([
      ['pnpm semantic-release', 'remote'],
      ['yarn release-it', 'remote'],
      ['pnpm exec np', 'remote'],
    ]);
  });

  it('finds a publication verb behind the options of the program, and not in a script’s own words', () => {
    check([
      ['cargo --color never --config net.retry=2 publish', 'remote'],
      ['poetry -C . -P . publish', 'remote'],
      ['uv --color never --directory pkg publish', 'remote'],
      ['lerna --loglevel silly --concurrency 1 publish', 'remote'],
      [
        'npm --loglevel info --otp 1 --tag next --access public --cache c --userconfig u publish',
        'remote',
      ],
      ['npm run dist', undefined],
      ['npm run auth', undefined],
      ['pnpm test publish', undefined],
      ['npm test -- owner', undefined],
      ['npm run publish', 'remote'],
      ['npm pub', 'remote'],
    ]);
  });

  it('reads every gradle task that publishes, and not the one that publishes to the local repository', () => {
    check([
      ['./gradlew publish', 'remote'],
      ['./gradlew publishPlugins', 'remote'],
      ['./gradlew publishToSonatype', 'remote'],
      ['./gradlew :app:publishAllPublicationsToCentralRepository', 'remote'],
      ['./gradlew publishToMavenLocal', undefined],
      ['./gradlew :app:publishMavenPublicationToMavenLocal', undefined],
    ]);
  });
});

describe.skipIf(!posix)('the smaller readings of the outside and discard rows', () => {
  it('reads `sed -i` by the platform it runs on: a BSD suffix word, or a GNU empty script', () => {
    const darwin: StopFacts = { ...FACTS, platform: 'darwin' };
    const linux: StopFacts = { ...FACTS, platform: 'linux' };
    check(
      [
        ['sed -i  /re/d f', undefined],
        ['sed -I  s/a/b/ /home/me/other/x', 'outside'],
      ],
      darwin,
    );
    expect(commandStop(['sed', '-i', '', '/re/d', 'f'], darwin)).toBeUndefined();
    expect(commandStop(['sed', '-i', '', 's/a/b/', '/etc/x'], darwin)).toBe('outside');
    expect(commandStop(['sed', '-n', '-i', '', '/home/me/other/notes.txt'], linux)).toBe('outside');
    expect(commandStop(['sed', '-ni', '', '/home/me/other/x', 'README.md'], linux)).toBe('outside');
    expect(
      commandStop(['sed', '-n', '-i', '', '/home/me/other/notes.txt'], darwin),
    ).toBeUndefined();
  });

  it('reads `kill` operands as the numbers they are', () => {
    check([
      ['kill -9 -1', 'outside'],
      ['kill -9 -01', 'outside'],
      ['kill -9 00', 'outside'],
      ['kill -9 +0', 'outside'],
      ['kill -9 -0', 'outside'],
      ['kill -9 1234', undefined],
      ['kill -9 -1234', undefined],
    ]);
  });

  it('lets the last option win in git: `--no-dry-run` and `--no-staged` turn the earlier one off', () => {
    check([
      ['git clean -n -fdx --no-dry-run', 'discard'],
      ['git clean -n -fd', undefined],
      ['git restore --staged --no-staged .', 'discard'],
      ['git restore --staged .', undefined],
    ]);
  });

  it('reads the directory curl is told to write into, and launchctl’s verb after `asuser`', () => {
    check([
      ['curl -o authorized_keys --output-dir /home/me/.ssh http://h', 'outside'],
      ['curl -O --output-dir /home/me/.ssh http://h', 'outside'],
      ['curl -O --output-dir sub http://h', undefined],
      ['launchctl asuser 501 bootstrap gui/501 x.plist', 'outside'],
      ['launchctl asuser 501 print gui/501', undefined],
    ]);
  });

  it('reads a short option of a cluster tool with its value attached', () => {
    check([
      ['kubectl -nkube-system get pods', undefined],
      ['kubectl -nkube-system delete pod x', 'remote'],
    ]);
  });
});

describe.skipIf(!posix)('a line that asks for more reading than the bounds allow', () => {
  it('is a stop, and is not read: a `find` whose `{}` would expand to hundreds of megabytes', () => {
    // Two start points of 16,000 characters and two commands of 8,000 `{}`: 64 KiB of argument, 128 MB per command if it were expanded.
    const argv = [
      'find',
      'a'.repeat(16_000),
      'b'.repeat(16_000),
      '-exec',
      'rm',
      '{}'.repeat(8_000),
      ';',
      '-exec',
      'rm',
      '{}'.repeat(8_000),
      ';',
    ];
    const started = performance.now();
    expect(commandStop(argv, FACTS)).toBe('outside');
    expect(performance.now() - started, 'read without expanding').toBeLessThan(2_000);
  });

  it('is a stop when a `find` holds more commands than are ever read', () => {
    const exec = Array.from({ length: 40 }, () => ['-exec', 'echo', ';']).flat();
    expect(commandStop(['find', '.', ...exec], FACTS)).toBe('outside');
  });

  it('control: a `find` with a few ordinary commands is read in full', () => {
    expect(
      commandStop(['find', '.', '-name', 'x', '-exec', 'echo', '{}', ';'], FACTS),
    ).toBeUndefined();
  });
});
