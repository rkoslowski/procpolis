/* SPDX-License-Identifier: GPL-2.0-only OR BSD-2-Clause */
/* Tells the sensor who sends signals to whom, and whom the kernel ends because memory ran out
 * (ADR 0032). See lives.bpf.c for how such a program is made. */

#include <linux/bpf.h>

#include <bpf/bpf_core_read.h>
#include <bpf/bpf_helpers.h>
#include <bpf/bpf_tracing.h>

#include "signal_record.h"

char LICENSE[] SEC("license") = "Dual BSD/GPL";

#pragma clang attribute push(__attribute__((preserve_access_index)), apply_to = record)

struct task_struct {
    int tgid;
    char comm[16];
    struct task_struct* group_leader;
};

struct kernel_siginfo {
    int si_code;
};

#pragma clang attribute pop

/* From the kernel's include/uapi/asm-generic/signal.h and siginfo.h. */
#define SIGKILL 9
#define SIGALRM 14
#define SIGCHLD 17
#define SIGURG 23
#define SIGVTALRM 26
#define SIGPROF 27
#define SIGIO 29
#define SI_USER 0
#define SI_QUEUE -1
#define SI_TIMER -2
#define SI_TKILL -6
/* From include/trace/events/signal.h: the process will get it. Others are ignored or pending. */
#define TRACE_SIGNAL_DELIVERED 0

struct {
    __uint(type, BPF_MAP_TYPE_RINGBUF);
    __uint(max_entries, 1 << 16);
} records SEC(".maps");

/* Both are shared with the sensor, as memory. */
__u32 watching; /* 1 if there is somebody to tell */
__u64 lost;     /* records that didn't fit */

static __always_inline struct signal_record* begin_record(struct task_struct* task, __u32 number,
                                                          __u32 cause) {
    struct signal_record* record = bpf_ringbuf_reserve(&records, sizeof(*record), 0);

    if (!record) {
        __sync_fetch_and_add(&lost, 1);
        return NULL;
    }
    record->pid = task->tgid;
    record->sender = 0;
    record->number = number;
    record->cause = cause;
    __builtin_memset(record->sender_name, 0, sizeof(record->sender_name));
    bpf_probe_read_kernel_str(record->name, sizeof(record->name), task->group_leader->comm);
    return record;
}

SEC("tp_btf/signal_generate")
int BPF_PROG(on_signal, int number, struct kernel_siginfo* info, struct task_struct* task,
             int group, int result) {
    __u32 current = bpf_get_current_pid_tgid() >> 32;
    struct signal_record* record;
    int from_process;
    int code = SI_USER;

    /* A child has ended: lives.bpf.c tells that better. */
    if (!watching || result != TRACE_SIGNAL_DELIVERED || number == SIGCHLD)
        return 0;
    /* The kernel passes 0 for "from the current process" and 1 for "from me" instead of a pointer.
     */
    if ((unsigned long)info > 1)
        code = BPF_CORE_READ(info, si_code);
    /* Timers tick on whatever processor is free, so the current process has nothing to do with it.
     */
    if (code == SI_TIMER)
        return 0;
    from_process =
        (unsigned long)info != 1 && (code == SI_USER || code == SI_QUEUE || code == SI_TKILL);
    if (from_process) {
        /* To itself: how threads of one program talk to each other. */
        if (task->tgid == current)
            return 0;
    } else if (number == SIGALRM || number == SIGVTALRM || number == SIGPROF || number == SIGIO ||
               number == SIGURG) {
        return 0; /* what a program has asked the kernel for, often many times a second */
    }
    record = begin_record(task, number, from_process ? SIGNAL_FROM_PROCESS : SIGNAL_FROM_KERNEL);
    if (!record)
        return 0;
    if (from_process) {
        record->sender = current;
        bpf_get_current_comm(record->sender_name, sizeof(record->sender_name));
    }
    bpf_ringbuf_submit(record, 0);
    return 0;
}

/* Kernels before 6.8 pass a number here and not the process. There, the verifier refuses this
 * program, and the sensor loads the other one alone. */
SEC("tp_btf/mark_victim")
int BPF_PROG(on_victim, struct task_struct* task) {
    struct signal_record* record;

    if (!watching)
        return 0;
    record = begin_record(task, SIGKILL, SIGNAL_OUT_OF_MEMORY);
    if (record)
        bpf_ringbuf_submit(record, 0);
    return 0;
}
