/** ADR-0176 filesystem capability controls on disposable files. */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';

const source = String.raw`
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/attr.h>
#include <sys/clonefile.h>
#include <sys/mount.h>
#include <sys/stat.h>
#include <unistd.h>

static void require(int passed, const char *operation) {
    if (!passed) {
        perror(operation);
        exit(1);
    }
}

struct identity {
    struct stat file;
    uint64_t clone_id;
};

static struct identity inspect(const char *name) {
    int fd = open(name, O_RDONLY | O_NOFOLLOW);
    require(fd >= 0, "open fixture");
    struct attrlist request = {
        .bitmapcount = ATTR_BIT_MAP_COUNT,
        .commonattr = ATTR_CMN_RETURNED_ATTRS,
        .forkattr = ATTR_CMNEXT_CLONEID,
    };
    struct {
        uint32_t length;
        attribute_set_t returned;
        uint64_t clone_id;
    } __attribute__((packed)) response = {0};
    struct identity result = {0};
    require(fstat(fd, &result.file) == 0, "stat fixture");
    if (fgetattrlist(fd, &request, &response, sizeof(response), FSOPT_ATTR_CMN_EXTENDED) == 0 &&
        response.length == sizeof(response) &&
        (response.returned.forkattr & ATTR_CMNEXT_CLONEID)) {
        result.clone_id = response.clone_id;
    }
    require(close(fd) == 0, "close fixture");
    return result;
}

int main(void) {
    struct statfs mount;
    require(statfs(".", &mount) == 0, "read filesystem type");
    struct attrlist request = {
        .bitmapcount = ATTR_BIT_MAP_COUNT,
        .volattr = ATTR_VOL_INFO | ATTR_VOL_CAPABILITIES,
    };
    struct {
        uint32_t length;
        vol_capabilities_attr_t bits;
    } volume = {0};
    int volume_read = getattrlist(".", &request, &volume, sizeof(volume), FSOPT_REPORT_FULLSIZE) == 0 &&
        volume.length == sizeof(volume);
    uint32_t capabilities = volume.bits.capabilities[VOL_CAPABILITIES_FORMAT];
    uint32_t valid = volume_read ? volume.bits.valid[VOL_CAPABILITIES_FORMAT] : 0;
    const char *clone_mapping = "unknown";
    if (valid & VOL_CAP_FMT_CLONE_MAPPING) {
        clone_mapping = (capabilities & VOL_CAP_FMT_CLONE_MAPPING) ? "available" : "unavailable";
    }

    int cloned = clonefile("original", "clone", CLONE_NOFOLLOW) == 0;
    struct identity original = inspect("original");
    struct identity independent = inspect("independent");
    struct identity clone = cloned ? inspect("clone") : (struct identity){0};
    int ordinary_clone_id_matches = cloned && original.clone_id != 0 &&
        original.clone_id == clone.clone_id && independent.clone_id != 0 &&
        independent.clone_id != clone.clone_id && original.file.st_dev == clone.file.st_dev &&
        original.file.st_ino != clone.file.st_ino && original.file.st_nlink == 1 &&
        clone.file.st_nlink == 1;
    printf("{\"filesystem\":\"%s\",\"local\":%s,\"caseSensitive\":%s,"
        "\"fullCloneTracking\":\"%s\",\"ordinaryCloneCreated\":%s,"
        "\"ordinaryCloneIdentityMatched\":%s}\n",
        mount.f_fstypename, (mount.f_flags & MNT_LOCAL) ? "true" : "false",
        (valid & VOL_CAP_FMT_CASE_SENSITIVE)
            ? ((capabilities & VOL_CAP_FMT_CASE_SENSITIVE) ? "true" : "false") : "null",
        clone_mapping, cloned ? "true" : "false", ordinary_clone_id_matches ? "true" : "false");
}
`;

assert.equal(process.platform, 'darwin', 'this capability probe requires macOS');
const root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-macos-workspace-')));
try {
  const env = { HOME: root, TMPDIR: root, PATH: '/usr/bin:/bin', LANG: 'C' };
  const execution = { cwd: root, env, encoding: 'utf8', timeout: 15_000, maxBuffer: 32_768 };
  const project = join(root, 'project');
  const view = join(root, 'view');
  const compilerArch = process.arch === 'x64' ? 'x86_64' : process.arch;
  await Promise.all([mkdir(project), mkdir(view)]);
  const fixtureBytes = Buffer.alloc(8192, 97);
  await Promise.all([
    writeFile(join(root, 'observe.c'), source),
    writeFile(join(root, 'original'), fixtureBytes),
    writeFile(join(root, 'independent'), fixtureBytes),
    writeFile(join(project, 'marker'), 'project'),
    writeFile(join(view, 'marker'), 'view'),
  ]);
  execFileSync(
    '/usr/bin/clang',
    ['-arch', compilerArch, '-Wall', '-Wextra', '-Werror', 'observe.c', '-o', 'observe'],
    execution,
  );
  const filesystem = JSON.parse(execFileSync(join(root, 'observe'), [], execution));
  const readMarkers = `for (const path of process.argv.slice(1)) console.log(require('node:fs').readFileSync(path, 'utf8'));`;
  const readFrom = (cwd) =>
    execFileSync(process.execPath, ['-e', readMarkers, 'marker', join(project, 'marker')], {
      ...execution,
      cwd,
    });
  assert.equal(readFrom(project), 'project\nproject\n');
  assert.equal(readFrom(view), 'view\nproject\n');
  console.log(
    JSON.stringify(
      {
        architecture: process.arch,
        kernel: release(),
        osBuild: execFileSync('/usr/bin/sw_vers', ['-buildVersion'], execution).trim(),
        filesystem,
        relativePathsFollowViewCwd: true,
        absolutePathsKeepOriginalTarget: true,
      },
      null,
      2,
    ),
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
