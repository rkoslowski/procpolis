# Threat model

Status: initial version (M0). It is completed in M3, when the privileged sensor arrives.

## What is worth protecting

| Asset | Why it matters |
| --- | --- |
| Host integrity | The sensor (from M3) holds capabilities that together are as good as root |
| The stream's content | It shows what is normally root-only: all processes, credentials, open files, sockets |
| The user's privacy in recordings | Paths, user names, command lines and IP addresses identify the user. So does the command line of the kernel, with the identifiers of its disks; the list of security settings tells an attacker where to start |
| The viewer's browser | It renders names that other users and remote parties control |

## Trust boundaries

```text
kernel ──► sensor (privileged, M3) ──► server (no capabilities) ──► browser ──► the person watching
                                               ▲                        ▲
                         local users and processes;          recording files from anywhere
                         websites in the same browser        (hosted demo, drag and drop)
```

## Adversaries and mitigations

| Adversary | Attack | Mitigation | Since |
| --- | --- | --- | --- |
| A website open in the user's browser | Opens `ws://127.0.0.1:PORT` (cross-site WebSocket hijacking) | Origin check on every upgrade; token | M0 |
| A website using DNS rebinding | Reaches the server under its own host name | Host check: only `127.0.0.1:PORT` and `localhost:PORT` | M0 |
| Another local user | Connects to the port | 256-bit token in a 0600 file; constant-time compare; 5 s auth deadline | M0 |
| A local process naming itself `<img onerror=…>` or with bidi characters | Script or spoofing in the UI | Names are bytes; sanitizer; `textContent` only; CSP with Trusted Types; ESLint bans `innerHTML` | M0/M1 |
| A system image or a USB device with hostile names (boot entries, sensors, modules) | Leads a reader out of its tree, or breaks the display | Facts are read with `openat2` and `RESOLVE_IN_ROOT`; limits on length and count; the same sanitizer as for file names; names are looked up in maps, so `constructor` finds nothing | M2 |
| A local user who renames directories during a scan | Leads the collector out of the chosen tree through a symlink | `openat2` with `RESOLVE_BENEATH`, `RESOLVE_NO_SYMLINKS` and `RESOLVE_NO_XDEV` | M1 |
| A crafted client message | Memory corruption or exhaustion in the server | 4 KiB limit; FlatBuffers Verifier; fuzzing | M0/M2 |
| A client that stops reading | Memory exhaustion in the server | At most 8 MiB of live frames and one keyframe are queued per client | M1 |
| A crafted recording file | Crash or hang in tools or the browser | Size limit per message; Verifier plus our own checks of column lengths, offsets and alignment in C++; bounds-checked frame reader in TS; fuzzing | M1 |
| Another local user | Reads a recording | Created with mode 0600; never overwrites or follows an existing file | M1 |
| An attacker who compromised the server | Pivot to root | Server has no capabilities, NoNewPrivs, dumpable=0, Landlock, seccomp; the sensor accepts only a minimal verified message set from one uid | M3 |
| Publishing a demo | Leaks personal data | Demo VM; allow-list redaction; leak check; CI privacy guard | M6 |

## Accepted risks

- Whoever can read the token file (the same user, or root) sees the full stream, including
  information that is normally root-only. That is the purpose of the tool; it is stated here so
  nobody mistakes it for a sandbox.
- Facts about the system leave out what identifies the machine and says nothing about its state: serial
  numbers, the machine ID and the host name are not read (ADR 0015).
- During development, `--allow-origin` admits the Vite dev server's origin. It is never on by default.
