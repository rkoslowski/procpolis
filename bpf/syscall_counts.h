/* SPDX-License-Identifier: GPL-2.0-only OR BSD-2-Clause */
/* The shape of what syscalls.bpf.c counts, for it and for collector/sources/src/syscalls.cpp. */
#pragma once

/* More than there are. Linux 7.2 has about 470, and some numbers are unused. */
#define SYSCALL_NUMBERS 512
/* Calls that have no number of their own here. */
#define SYSCALL_UNKNOWN (SYSCALL_NUMBERS - 2)
#define SYSCALL_32_BIT (SYSCALL_NUMBERS - 1)

/* On a larger machine, two processors share a row. Then a count can get lost now and then. */
#define SYSCALL_PROCESSORS 256
