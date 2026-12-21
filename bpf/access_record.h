/* SPDX-License-Identifier: GPL-2.0-only OR BSD-2-Clause */
/* What accesses.bpf.c writes into its ring buffer, for collector/sources/src/accesses.cpp. */
#pragma once

#include <linux/types.h>

#define ACCESS_PATH_SIZE 256

/* How long the kernel stays silent about the same process and the same file, in nanoseconds. */
#define ACCESS_PAUSE 1000000000ULL

struct access_record {
    __u64 inode;
    __u32 pid;
    __u16 written;
    __u16 path_size; /* with the NUL at the end */
    char path[ACCESS_PATH_SIZE];
};
