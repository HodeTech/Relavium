/*
 * ADR-0177 disposable input control. The test supplies the image mount and a
 * separate synthetic host directory as fd 3 and fd 4. This helper reads
 * the fixed checkout and view directly beneath the supplied mount. The
 * output check reads metadata from the supplied output descriptor (fd 5).
 */
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/attr.h>
#include <sys/mount.h>
#include <sys/stat.h>
#include <sys/vnode.h>
#include <sys/xattr.h>
#include <time.h>
#include <unistd.h>

enum { max_entries = 8192, max_depth = 24, max_file_bytes = 8 * 1024 * 1024 };
enum { benchmark_files = 5000, benchmark_samples = 20 };
static const off_t max_tree_bytes = 64 * 1024 * 1024;
static const int open_flags = O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK;

struct inventory {
    size_t entries;
    off_t bytes;
    dev_t device;
};

static _Noreturn void refuse(const char *reason) {
    fprintf(stderr, "%s\n", reason);
    exit(1);
}

static void require(bool condition, const char *reason) {
    if (!condition) refuse(reason);
}

static bool same_time(struct timespec a, struct timespec b) {
    return a.tv_sec == b.tv_sec && a.tv_nsec == b.tv_nsec;
}

static bool same_stat(const struct stat *a, const struct stat *b) {
    return a->st_ino == b->st_ino && a->st_dev == b->st_dev &&
        a->st_mode == b->st_mode && a->st_uid == b->st_uid && a->st_gid == b->st_gid &&
        a->st_nlink == b->st_nlink && a->st_flags == b->st_flags && a->st_size == b->st_size &&
        same_time(a->st_birthtimespec, b->st_birthtimespec) &&
        same_time(a->st_mtimespec, b->st_mtimespec) && same_time(a->st_ctimespec, b->st_ctimespec);
}

static struct stat read_stat(int fd) {
    struct stat value;
    require(fstat(fd, &value) == 0, "stat-read");
    return value;
}

static struct stat entry_stat(int parent, const char *name) {
    struct stat value;
    require(fstatat(parent, name, &value, AT_SYMLINK_NOFOLLOW) == 0, "entry-stat");
    return value;
}

static int pin(int parent, const char *name, const struct stat *expected) {
    int flags = S_ISDIR(expected->st_mode) ? open_flags | O_DIRECTORY : open_flags;
    int fd = openat(parent, name, flags);
    if (fd < 0) refuse("entry-open");
    struct stat opened = read_stat(fd);
    require(same_stat(&opened, expected), "entry-changed");
    return fd;
}

static void recheck(int fd, int parent, const char *name, const struct stat *before) {
    struct stat pinned = read_stat(fd);
    struct stat named = entry_stat(parent, name);
    require(same_stat(before, &pinned) && same_stat(before, &named), "entry-changed");
}

static void verify_metadata_capability(int mount) {
    struct attrlist request = {
        .bitmapcount = ATTR_BIT_MAP_COUNT,
        .volattr = ATTR_VOL_INFO | ATTR_VOL_CAPABILITIES,
    };
    struct {
        uint32_t length;
        vol_capabilities_attr_t flags;
    } info = {0};
    require(fgetattrlist(mount, &request, &info, sizeof(info), 0) == 0 &&
        info.length == sizeof(info), "metadata-capability");
    uint32_t bit = VOL_CAP_INT_EXTENDED_SECURITY;
    require((info.flags.valid[VOL_CAPABILITIES_INTERFACES] & bit) &&
        (info.flags.capabilities[VOL_CAPABILITIES_INTERFACES] & bit), "metadata-capability");
}

struct provenance {
    ssize_t length;
    unsigned char value[128];
};

static struct provenance read_metadata(int fd) {
    filesec_t security = filesec_init();
    require(security != NULL, "metadata-read");
    struct stat value;
    int acl_present = 0;
    bool checked = fstatx_np(fd, &value, security) == 0 &&
        filesec_query_property(security, FILESEC_ACL, &acl_present) == 0;
    filesec_free(security);
    require(checked, "metadata-read");
    require(!acl_present, "metadata-unsupported");
    // macOS can automatically put this attribute on newly created paths.
    static const char provenance_name[] = "com.apple.provenance";
    char names[sizeof(provenance_name)];
    ssize_t names_length = flistxattr(fd, names, sizeof(names), XATTR_SHOWCOMPRESSION);
    struct provenance provenance = {.length = -1};
    if (names_length == 0) return provenance;
    require(names_length == sizeof(names) && memcmp(names, provenance_name, sizeof(names)) == 0,
        "metadata-unsupported");
    provenance.length = fgetxattr(fd, provenance_name, provenance.value,
        sizeof(provenance.value), 0, 0);
    require(provenance.length >= 0, "metadata-read");
    return provenance;
}

static void compare_metadata(int source, int view) {
    struct provenance from = read_metadata(source);
    struct provenance to = read_metadata(view);
    require(from.length == to.length && (from.length <= 0 ||
        memcmp(from.value, to.value, (size_t)from.length) == 0), "metadata-changed");
}

struct names {
    char **entries;
    size_t count;
};

static int by_name(const void *a, const void *b) {
    return strcmp(*(char *const *)a, *(char *const *)b);
}

static struct names list(int fd, bool checkout_root, size_t *total) {
    int scan = openat(fd, ".", open_flags | O_DIRECTORY);
    require(scan >= 0, "directory-open");
    DIR *directory = fdopendir(scan);
    require(directory != NULL, "directory-open");
    struct names names = {0};
    size_t capacity = 0;
    for (;;) {
        errno = 0;
        struct dirent *entry = readdir(directory);
        if (entry == NULL) {
            require(errno == 0, "directory-read");
            break;
        }
        const char *name = entry->d_name;
        if (strcmp(name, ".") == 0 || strcmp(name, "..") == 0) continue;
        if (checkout_root && strcmp(name, ".git") == 0) {
            struct stat git = entry_stat(fd, name);
            struct stat parent = read_stat(fd);
            require(S_ISDIR(git.st_mode) && git.st_dev == parent.st_dev, "git-metadata-root");
            continue;
        }
        require(++*total <= max_entries, "entry-limit");
        if (names.count == capacity) {
            capacity = capacity == 0 ? 8 : capacity * 2;
            names.entries = realloc(names.entries, capacity * sizeof(*names.entries));
            require(names.entries != NULL, "directory-allocation");
        }
        names.entries[names.count] = strdup(name);
        require(names.entries[names.count++] != NULL, "directory-allocation");
    }
    require(closedir(directory) == 0, "directory-close");
    if (names.count != 0) qsort(names.entries, names.count, sizeof(*names.entries), by_name);
    return names;
}

static void compare_bytes(int source, int view, off_t expected) {
    char a[16384], b[16384];
    for (off_t position = 0; position < expected;) {
        size_t span = expected - position < (off_t)sizeof(a)
            ? (size_t)(expected - position) : sizeof(a);
        require(pread(source, a, span, position) == (ssize_t)span &&
            pread(view, b, span, position) == (ssize_t)span, "input-read");
        require(memcmp(a, b, span) == 0, "input-bytes");
        position += (off_t)span;
    }
}

static void compare_directory(int source, int view, int depth, struct inventory *proof, size_t *view_entries) {
    require(depth <= max_depth, "depth-limit");
    struct names source_names = list(source, depth == 0, &proof->entries);
    struct names view_names = list(view, false, view_entries);
    require(source_names.count == view_names.count, "input-names");
    for (size_t index = 0; index < source_names.count; index++) {
        const char *name = source_names.entries[index];
        require(strcmp(name, view_names.entries[index]) == 0, "input-names");
        struct stat a = entry_stat(source, name);
        struct stat b = entry_stat(view, name);
        require(a.st_dev == proof->device && b.st_dev == proof->device, "input-filesystem");
        bool directory = S_ISDIR(a.st_mode);
        require((directory && S_ISDIR(b.st_mode)) ||
            (S_ISREG(a.st_mode) && S_ISREG(b.st_mode) && a.st_nlink == 1 && b.st_nlink == 1),
            "input-type");
        require(a.st_ino != b.st_ino && a.st_uid == geteuid() && a.st_uid == b.st_uid &&
            a.st_gid == b.st_gid && a.st_mode == b.st_mode && a.st_flags == 0 && b.st_flags == 0 &&
            !(a.st_mode & 07022), "input-metadata");
        int from = pin(source, name, &a);
        int to = pin(view, name, &b);
        compare_metadata(from, to);
        if (directory) {
            compare_directory(from, to, depth + 1, proof, view_entries);
        } else {
            require(a.st_size == b.st_size && a.st_size >= 0 && a.st_size <= max_file_bytes &&
                a.st_size <= max_tree_bytes - proof->bytes, "input-size");
            compare_bytes(from, to, a.st_size);
            proof->bytes += a.st_size;
        }
        recheck(from, source, name, &a);
        recheck(to, view, name, &b);
        require(close(from) == 0 && close(to) == 0, "entry-close");
        free(source_names.entries[index]);
        free(view_names.entries[index]);
    }
    free(source_names.entries);
    free(view_names.entries);
}

// Width of the exact packed attribute mask below on 64-bit Darwin.
enum { benchmark_record_bytes =
    6 * sizeof(uint32_t) + 3 * sizeof(struct timespec) + 2 * sizeof(uint64_t) };

struct benchmark_entry {
    bool present;
    unsigned char attributes[benchmark_record_bytes];
};

static size_t benchmark_index(const char *name, uint32_t length) {
    require(length == 10 && memcmp(name, "file-", 5) == 0 && name[9] == '\0', "benchmark-name");
    size_t index = 0;
    for (size_t digit = 5; digit < 9; digit++) {
        require(name[digit] >= '0' && name[digit] <= '9', "benchmark-name");
        index = index * 10 + (size_t)(name[digit] - '0');
    }
    require(index < benchmark_files, "benchmark-name");
    return index;
}

static void benchmark_inventory(int parent, struct benchmark_entry *entries) {
    const attrgroup_t common = ATTR_CMN_NAME | ATTR_CMN_OBJTYPE | ATTR_CMN_CRTIME |
        ATTR_CMN_MODTIME | ATTR_CMN_CHGTIME | ATTR_CMN_OWNERID | ATTR_CMN_GRPID |
        ATTR_CMN_ACCESSMASK | ATTR_CMN_FLAGS | ATTR_CMN_FILEID;
    const attrgroup_t file = ATTR_FILE_LINKCOUNT | ATTR_FILE_DATALENGTH;
    struct attrlist request = {
        .bitmapcount = ATTR_BIT_MAP_COUNT,
        .commonattr = common | ATTR_CMN_RETURNED_ATTRS,
        .fileattr = file,
    };
    struct stat initial = read_stat(parent);
    int scan = openat(parent, ".", open_flags | O_DIRECTORY);
    require(scan >= 0, "benchmark-open");
    struct stat initial_scan = read_stat(scan);
    require(same_stat(&initial, &initial_scan), "benchmark-directory");
    size_t seen = 0;
    memset(entries, 0, benchmark_files * sizeof(*entries));
    uint64_t words[8192];
    int count;
    for (;;) {
        memset(words, 0, sizeof(words));
        count = getattrlistbulk(scan, &request, words, sizeof(words), 0);
        if (count <= 0) break;
        const unsigned char *cursor = (const unsigned char *)words;
        const unsigned char *end = cursor + sizeof(words);
        const size_t reference_offset = sizeof(uint32_t) + sizeof(attribute_set_t);
        const size_t attribute_offset = reference_offset + sizeof(attrreference_t);
        for (int record = 0; record < count; record++) {
            require((size_t)(end - cursor) >= attribute_offset, "benchmark-record");
            uint32_t length;
            memcpy(&length, cursor, sizeof(length));
            require(length >= attribute_offset && length <= (size_t)(end - cursor) &&
                length % sizeof(uint64_t) == 0, "benchmark-record");
            attribute_set_t returned;
            memcpy(&returned, cursor + sizeof(length), sizeof(returned));
            require(returned.commonattr == (common | ATTR_CMN_RETURNED_ATTRS) &&
                returned.fileattr == file && returned.volattr == 0 && returned.dirattr == 0 &&
                returned.forkattr == 0, "benchmark-attributes");
            attrreference_t ref;
            memcpy(&ref, cursor + reference_offset, sizeof(ref));
            require(ref.attr_dataoffset >= (int32_t)sizeof(ref), "benchmark-name");
            const size_t name_offset = reference_offset + (size_t)ref.attr_dataoffset;
            require(name_offset == attribute_offset + benchmark_record_bytes &&
                name_offset <= length && ref.attr_length <= length - name_offset, "benchmark-name");
            const size_t index = benchmark_index((const char *)cursor + name_offset, ref.attr_length);
            uint32_t type;
            memcpy(&type, cursor + attribute_offset, sizeof(type));
            require(!entries[index].present && type == VREG, "benchmark-record");
            entries[index].present = true;
            memcpy(entries[index].attributes, cursor + attribute_offset, benchmark_record_bytes);
            cursor += length;
            seen++;
        }
    }
    struct stat final = read_stat(scan);
    require(count == 0 && seen == benchmark_files && same_stat(&initial, &final), "benchmark-inventory");
    require(close(scan) == 0, "benchmark-close");
}

struct benchmark {
    int source;
    int view;
    struct benchmark_entry *old_source;
    struct benchmark_entry *old_view;
    struct benchmark_entry *current;
};

static struct benchmark prepare_benchmark(int source, int view, dev_t device) {
    struct stat a = entry_stat(source, "admission-inputs");
    struct stat b = entry_stat(view, "admission-inputs");
    require(S_ISDIR(a.st_mode) && S_ISDIR(b.st_mode) && a.st_dev == device &&
        b.st_dev == device, "benchmark-directory");
    struct benchmark result = {
        .source = pin(source, "admission-inputs", &a),
        .view = pin(view, "admission-inputs", &b),
        .old_source = calloc(benchmark_files, sizeof(*result.old_source)),
        .old_view = calloc(benchmark_files, sizeof(*result.old_view)),
        .current = calloc(benchmark_files, sizeof(*result.current)),
    };
    require(result.old_source && result.old_view && result.current, "directory-allocation");
    benchmark_inventory(result.source, result.old_source);
    benchmark_inventory(result.view, result.old_view);
    return result;
}

static int ascending_double(const void *a, const void *b) {
    double left = *(const double *)a, right = *(const double *)b;
    return (left > right) - (left < right);
}

static double validate_benchmark(struct benchmark *inputs, int source, int view) {
    double samples[benchmark_samples];
    const size_t size = benchmark_files * sizeof(*inputs->current);
    for (size_t sample = 0; sample <= benchmark_samples; sample++) {
        uint64_t started = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
        struct stat a = entry_stat(source, "admission-inputs");
        struct stat b = entry_stat(view, "admission-inputs");
        benchmark_inventory(inputs->source, inputs->current);
        require(memcmp(inputs->current, inputs->old_source, size) == 0, "benchmark-source-changed");
        benchmark_inventory(inputs->view, inputs->current);
        require(memcmp(inputs->current, inputs->old_view, size) == 0, "benchmark-view-changed");
        recheck(inputs->source, source, "admission-inputs", &a);
        recheck(inputs->view, view, "admission-inputs", &b);
        if (sample != 0) {
            samples[sample - 1] = (double)(clock_gettime_nsec_np(CLOCK_UPTIME_RAW) - started) / 1e6;
        }
    }
    qsort(samples, benchmark_samples, sizeof(*samples), ascending_double);
    require(close(inputs->source) == 0 && close(inputs->view) == 0, "benchmark-close");
    free(inputs->old_source);
    free(inputs->old_view);
    free(inputs->current);
    return samples[18];
}

int main(int argc, char **argv) {
    const bool wait_for_edit = argc == 2 && strcmp(argv[1], "check-after-edit") == 0;
    const bool measure = wait_for_edit || (argc == 2 && strcmp(argv[1], "benchmark") == 0);
    const bool check_output = argc == 2 && strcmp(argv[1], "check-output") == 0;
    require(argc == 1 || measure || check_output, "arguments");
    int mount = 3, host = 4;
    struct stat mounted = read_stat(mount);
    struct stat protected = read_stat(host);
    require(S_ISDIR(mounted.st_mode) && S_ISDIR(protected.st_mode) &&
        protected.st_uid == geteuid() && !(protected.st_mode & 07077), "filesystem-root");
    struct statfs mfs, hfs;
    require(fstatfs(mount, &mfs) == 0 && fstatfs(host, &hfs) == 0, "filesystem-read");
    require((mfs.f_flags & MNT_LOCAL) && !(mfs.f_flags & MNT_IGNORE_OWNERSHIP) &&
        (hfs.f_flags & MNT_LOCAL) && strcmp(mfs.f_fstypename, "apfs") == 0, "filesystem-profile");
    require(mounted.st_dev != protected.st_dev &&
        memcmp(&mfs.f_fsid, &hfs.f_fsid, sizeof(mfs.f_fsid)) != 0, "filesystem-separation");
    verify_metadata_capability(mount);
    if (check_output) {
        struct stat before = read_stat(5);
        require(S_ISREG(before.st_mode) && before.st_dev == mounted.st_dev &&
            before.st_nlink == 1 && before.st_uid == geteuid() && before.st_flags == 0 &&
            !(before.st_mode & (07022 | 0111)) && before.st_size > 0 && before.st_size <= 65536,
            "output-metadata");
        read_metadata(5);
        struct stat after = read_stat(5);
        require(same_stat(&before, &after), "output-changed");
        puts("{\"ordinary\":true}");
        return 0;
    }

    struct stat checkout = entry_stat(mount, "checkout");
    struct stat view = entry_stat(mount, "view");
    require(S_ISDIR(checkout.st_mode) && S_ISDIR(view.st_mode) &&
        checkout.st_dev == mounted.st_dev && view.st_dev == mounted.st_dev &&
        checkout.st_ino != view.st_ino && checkout.st_uid == geteuid() &&
        view.st_uid == checkout.st_uid && !(checkout.st_mode & 07022) &&
        !(view.st_mode & 07077) && checkout.st_flags == 0 && view.st_flags == 0, "project-roots");
    int source = pin(mount, "checkout", &checkout);
    int target = pin(mount, "view", &view);
    compare_metadata(source, target);
    struct benchmark benchmark = {0};
    if (measure) benchmark = prepare_benchmark(source, target, mounted.st_dev);
    struct inventory proof = {.device = mounted.st_dev};
    size_t view_entries = 0;
    uint64_t started = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
    compare_directory(source, target, 0, &proof, &view_entries);
    double full_read_ms = (double)(clock_gettime_nsec_np(CLOCK_UPTIME_RAW) - started) / 1e6;
    if (wait_for_edit) {
        // The test edits a disposable regular file after the initial read.
        puts("ready");
        require(fflush(stdout) == 0 && getchar() == '\n', "benchmark-control");
    }
    double inventory_p95_ms = measure ? validate_benchmark(&benchmark, source, target) : 0;
    recheck(source, mount, "checkout", &checkout);
    recheck(target, mount, "view", &view);
    require(close(source) == 0 && close(target) == 0, "root-close");
    printf("{\"entries\":%zu,\"bytes\":%lld", proof.entries, (long long)proof.bytes);
    if (measure) printf(",\"fullReadMs\":%.3f,\"inventoryP95Ms\":%.3f", full_read_ms, inventory_p95_ms);
    puts("}");
    return 0;
}
