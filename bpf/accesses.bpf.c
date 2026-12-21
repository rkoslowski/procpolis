/* SPDX-License-Identifier: GPL-2.0-only OR BSD-2-Clause */
/* Tells the sensor which process reads or writes which file (ADR 0032). It runs at every read() and
 * write() of the whole system, so it isn't loaded unless somebody asks for it, and it says the same
 * thing only once per second. */

#include <linux/bpf.h>

#include <bpf/bpf_core_read.h>
#include <bpf/bpf_helpers.h>
#include <bpf/bpf_tracing.h>

#include "access_record.h"

char LICENSE[] SEC("license") = "Dual BSD/GPL";

#pragma clang attribute push(__attribute__((preserve_access_index)), apply_to = record)

struct super_block {
    unsigned int s_dev;
    unsigned long s_magic;
};

struct inode {
    unsigned short i_mode;
    unsigned long i_ino;
    struct super_block* i_sb;
};

struct path {
    void* mnt;
};

struct file {
    struct path f_path;
    struct inode* f_inode;
};

#pragma clang attribute pop

#define S_IFMT 0170000
#define S_IFREG 0100000
#define MAY_WRITE 2
/* From the kernel's include/uapi/linux/magic.h: these have no files, only answers. */
#define PROC_SUPER_MAGIC 0x9fa0
#define SYSFS_MAGIC 0x62656572
#define CGROUP2_SUPER_MAGIC 0x63677270

struct access {
    __u64 inode;
    __u32 device;
    __u32 pid;
    __u64 written;
};

/* When each was told last. If it is full, the kernel forgets who hasn't been seen for longest. */
struct {
    __uint(type, BPF_MAP_TYPE_LRU_HASH);
    __uint(max_entries, 16384);
    __type(key, struct access);
    __type(value, __u64);
} told SEC(".maps");

struct {
    __uint(type, BPF_MAP_TYPE_RINGBUF);
    __uint(max_entries, 1 << 20);
} records SEC(".maps");

/* All are shared with the sensor, as memory. */
__u32 watching; /* 1 if there is somebody to tell */
__u32 sensor;   /* its process, which reads all the time to find out what we want to know */
__u64 lost;     /* records that didn't fit */

/* The kernel asks here whether a process may use a file that it has open, before each read and
 * write. vfs_read() and vfs_write() would miss the calls that copy from file to file. */
SEC("fentry/security_file_permission")
int BPF_PROG(on_access, struct file* file, int mask) {
    struct inode* inode = file->f_inode;
    struct access_record* record;
    struct access access = {};
    unsigned long magic;
    __u64 now;
    __u64* last;
    long size;

    if (!watching || (inode->i_mode & S_IFMT) != S_IFREG)
        return 0;
    access.pid = bpf_get_current_pid_tgid() >> 32;
    magic = inode->i_sb->s_magic;
    if (access.pid == sensor || magic == PROC_SUPER_MAGIC || magic == SYSFS_MAGIC ||
        magic == CGROUP2_SUPER_MAGIC)
        return 0;
    access.inode = inode->i_ino;
    access.device = inode->i_sb->s_dev;
    access.written = (mask & MAY_WRITE) != 0;
    now = bpf_ktime_get_ns();
    last = bpf_map_lookup_elem(&told, &access);
    if (last && now - *last < ACCESS_PAUSE)
        return 0;
    bpf_map_update_elem(&told, &access, &now, BPF_ANY);

    record = bpf_ringbuf_reserve(&records, sizeof(*record), 0);
    if (!record) {
        __sync_fetch_and_add(&lost, 1);
        return 0;
    }
    record->inode = access.inode;
    record->pid = access.pid;
    record->written = access.written;
    size = bpf_d_path(&file->f_path, record->path, sizeof(record->path));
    record->path_size = size < 0 ? 0 : size;
    bpf_ringbuf_submit(record, 0);
    return 0;
}
