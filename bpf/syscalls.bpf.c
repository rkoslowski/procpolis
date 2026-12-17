/* SPDX-License-Identifier: GPL-2.0-only OR BSD-2-Clause */
/* Counts every system call by its number (ADR 0022). All programs pay for this with every call that
 * they make, so it does as little as possible, and only runs if somebody asked for it. */

#include <linux/bpf.h>

#include <bpf/bpf_helpers.h>
#include <bpf/bpf_tracing.h>

#include "syscall_counts.h"

char LICENSE[] SEC("license") = "Dual BSD/GPL";

/* See lives.bpf.c: only what we read, and libbpf finds out where that is. */
#pragma clang attribute push(__attribute__((preserve_access_index)), apply_to = record)

struct thread_info {
    __u32 status;
};

struct task_struct {
    struct thread_info thread_info;
};

#pragma clang attribute pop

struct pt_regs;

/* From the kernel's arch/x86/include/asm/thread_info.h: a call in the way of 32-bit programs. */
#define TS_COMPAT 0x0002

/* Shared with the sensor, as memory. Every processor has a row, so none of them has to wait for
 * another one, and counting needs no atomic instruction. */
__u64 counts[SYSCALL_PROCESSORS][SYSCALL_NUMBERS];

SEC("tp_btf/sys_enter")
int BPF_PROG(on_call, struct pt_regs* regs, long number) {
    __u32 row = bpf_get_smp_processor_id() & (SYSCALL_PROCESSORS - 1);
    __u64 column = number;

    /* Those have other numbers for the same calls. */
    if (bpf_get_current_task_btf()->thread_info.status & TS_COMPAT)
        column = SYSCALL_32_BIT;
    else if (column >= SYSCALL_UNKNOWN)
        column = SYSCALL_UNKNOWN;
    counts[row][column]++;
    return 0;
}
