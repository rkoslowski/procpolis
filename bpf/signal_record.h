/* SPDX-License-Identifier: GPL-2.0-only OR BSD-2-Clause */
/* What signals.bpf.c writes into its ring buffer, for collector/sources/src/signals.cpp. */
#pragma once

#include <linux/types.h>

enum {
    SIGNAL_FROM_PROCESS = 0,
    SIGNAL_FROM_KERNEL = 1,
    SIGNAL_OUT_OF_MEMORY = 2,
};

#define SIGNAL_NAME_SIZE 16 /* TASK_COMM_LEN */

struct signal_record {
    __u32 pid;    /* who gets it */
    __u32 sender; /* 0 if it is the kernel */
    __u32 number;
    __u32 cause;
    char name[SIGNAL_NAME_SIZE];
    char sender_name[SIGNAL_NAME_SIZE];
};
