/* SPDX-License-Identifier: GPL-2.0-only OR BSD-2-Clause */
/* What lives.bpf.c writes into its ring buffer. C, because both sides include it: the program in
 * the kernel and collector/sources/src/lives.cpp. They are always built together, so it may change.
 */
#pragma once

#include <linux/types.h>

enum {
    LIFE_FORK = 1,
    LIFE_EXEC = 2,
    LIFE_EXIT = 3,
};

/* Enough for nearly every path. A longer one is cut, and then not used. */
#define LIFE_PATH_SIZE 256

struct life_record {
    __u64 time;    /* CLOCK_MONOTONIC, in nanoseconds */
    __u64 started; /* when the process began: CLOCK_BOOTTIME, in nanoseconds */
    __u32 pid;
    __u32 kind;
    union {
        struct {
            __u32 parent;
        } fork;
        struct {
            __u64 inode;
            __u32 path_size; /* with the NUL at the end */
        } exec;              /* followed by LIFE_PATH_SIZE bytes of path */
        struct {
            __u64 lasted; /* since it began, in nanoseconds */
            __s32 status; /* as wait() returns it */
        } exit;
    };
};
