/* SPDX-License-Identifier: GPL-2.0-only OR BSD-2-Clause */
/* Tells the sensor about every process that begins, every program that starts and every process
 * that ends (ADR 0020). Runs in the kernel, at three of its tracepoints.
 *
 * It only reports. What it says is raw, and lives.cpp makes sense of it: code here is checked by
 * the kernel's verifier, hard to test, and paid for by every program that starts. */

#include <linux/bpf.h>

#include <bpf/bpf_core_read.h>
#include <bpf/bpf_helpers.h>
#include <bpf/bpf_tracing.h>

#include "life_record.h"

/* Some helpers are only for programs with a license that is compatible with the kernel's. */
char LICENSE[] SEC("license") = "Dual BSD/GPL";

/* The parts of the kernel's structs that we read. Where they are differs between kernels: for every
 * access, the compiler leaves a note with the names, and libbpf puts in the offsets of the kernel
 * at hand when it loads the program (CO-RE). The usual way is a header with all 170,000 lines of
 * the kernel's types, generated with bpftool. These are the few that matter. */
#pragma clang attribute push(__attribute__((preserve_access_index)), apply_to = record)

typedef struct {
    int counter;
} atomic_t;

struct signal_struct {
    atomic_t live; /* threads that haven't ended */
    unsigned int flags;
    int group_exit_code;
};

struct task_struct {
    int pid;  /* what the rest of the world calls a thread ID */
    int tgid; /* ... and what it calls a process ID */
    int exit_code;
    __u64 start_boottime;
    struct task_struct* real_parent;
    struct task_struct* group_leader;
    struct signal_struct* signal;
};

struct inode {
    unsigned long i_ino;
};

struct file {
    struct inode* f_inode;
};

struct linux_binprm {
    struct file* file;
    const char* interp;
};

#pragma clang attribute pop

/* From the kernel's include/linux/sched/signal.h: all threads end with group_exit_code. */
#define SIGNAL_GROUP_EXIT 0x00000004

/* One buffer for all processors, so the records are in the order in which things happened. The
 * older perf buffer has one for each of them. */
struct {
    __uint(type, BPF_MAP_TYPE_RINGBUF);
    __uint(max_entries, 1 << 20);
} records SEC(".maps");

/* Both are shared with the sensor, as memory. */
__u32 watching; /* 1 if there is somebody to tell */
__u64 lost;     /* records that didn't fit */

/* A record of `size` bytes, or NULL if it isn't wanted or the buffer is full. */
static __always_inline struct life_record* begin_record(__u64 size, __u32 kind,
                                                        struct task_struct* task) {
    struct life_record* record;

    if (!watching)
        return NULL;
    record = bpf_ringbuf_reserve(&records, size, 0);
    if (!record) {
        __sync_fetch_and_add(&lost, 1);
        return NULL;
    }
    record->time = bpf_ktime_get_ns();
    /* Of the thread that began it, as in /proc. Others can be younger. */
    record->started = task->group_leader->start_boottime;
    record->pid = task->tgid;
    record->kind = kind;
    return record;
}

SEC("tp_btf/sched_process_fork")
int BPF_PROG(on_fork, struct task_struct* parent, struct task_struct* child) {
    struct life_record* record;

    if (child->pid != child->tgid)
        return 0; /* only a new thread */
    record = begin_record(sizeof(*record), LIFE_FORK, child);
    if (!record)
        return 0;
    /* Not `parent`: whoever calls clone() can make it a child of its own parent. */
    record->fork.parent = child->real_parent->tgid;
    bpf_ringbuf_submit(record, 0);
    return 0;
}

SEC("tp_btf/sched_process_exec")
int BPF_PROG(on_exec, struct task_struct* task, int old_pid, struct linux_binprm* binary) {
    struct life_record* record;
    long size;

    record = begin_record(sizeof(*record) + LIFE_PATH_SIZE, LIFE_EXEC, task);
    if (!record)
        return 0;
    /* For a script, both are its interpreter. That is also what /proc/PID/exe says. */
    record->exec.inode = binary->file->f_inode->i_ino;
    size = bpf_probe_read_kernel_str(record + 1, LIFE_PATH_SIZE, binary->interp);
    record->exec.path_size = size < 0 ? 0 : size;
    bpf_ringbuf_submit(record, 0);
    return 0;
}

/* Called for every thread. Newer kernels pass a second argument that says whether it is the last
 * one, but a program that asks for it can't be loaded on older ones. */
SEC("tp_btf/sched_process_exit")
int BPF_PROG(on_exit, struct task_struct* task) {
    struct signal_struct* signal = task->signal;
    struct life_record* record;

    /* If the last threads end at the same moment, each of them sees 0 here, and there is more than
     * one record. The sensor keeps the first. */
    if (signal->live.counter != 0)
        return 0;
    record = begin_record(sizeof(*record), LIFE_EXIT, task);
    if (!record)
        return 0;
    /* The same rule as in the kernel's wait_task_zombie(). */
    record->exit.status =
        signal->flags & SIGNAL_GROUP_EXIT ? signal->group_exit_code : task->group_leader->exit_code;
    record->exit.lasted = bpf_ktime_get_boot_ns() - record->started;
    bpf_ringbuf_submit(record, 0);
    return 0;
}
