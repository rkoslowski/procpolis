# Threat model

Status: the split into sensor and server is in place (ADR 0018), and so is the unit that gives the sensor its rights (ADR 0019).

## What is worth protecting

| Asset | Why it matters |
| --- | --- |
| Host integrity | The sensor can hold capabilities that are as good as root (`just sensor-up`) |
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
| Another local user | Takes the port once the server has ended, and waits for the page to connect again | The token the page sends there is worthless: each start makes a new one. A false city could still be shown in that tab, but its names go through the same sanitizer | M6 |
| A local process naming itself `<img onerror=…>` or with bidi characters | Script or spoofing in the UI | Names are bytes; sanitizer; `textContent` only; CSP with Trusted Types; ESLint bans `innerHTML` | M0/M1 |
| Another local user | Puts misleading names where others look: control groups, shared memory, threads, locked files | The same limits, parsers as bytes, fuzzing and sanitizer as for process names | M3 |
| A system image or a USB device with hostile names (boot entries, sensors, modules) | Leads a reader out of its tree, or breaks the display | Facts are read with `openat2` and `RESOLVE_IN_ROOT`; limits on length and count; the same sanitizer as for file names; names are looked up in maps, so `constructor` finds nothing | M2 |
| A local user who renames directories during a scan | Leads the collector out of the chosen tree through a symlink | `openat2` with `RESOLVE_BENEATH`, `RESOLVE_NO_SYMLINKS` and `RESOLVE_NO_XDEV` | M1 |
| A crafted client message | Memory corruption or exhaustion in the server | 4 KiB limit; FlatBuffers Verifier; fuzzing | M0/M2 |
| A local process that chooses its own name, arguments and folder | Breaks a parser in the sensor, or the display | `/proc` files are parsed as bytes with limits, fuzzed; the same sanitizer as for file names | M3 |
| A client that stops reading | Memory exhaustion in the server | At most 8 MiB of live frames and one keyframe are queued per client | M1 |
| A crafted recording file | Crash or hang in tools or the browser | Size limit per message; Verifier plus our own checks of column lengths, offsets and alignment in C++; bounds-checked frame reader in TS; fuzzing | M1 |
| Another local user | Reads a recording | Created with mode 0600; never overwrites or follows an existing file | M1 |
| An attacker who compromised the server | Reads your files, or attacks the sensor and becomes root | The server has no capabilities, NoNewPrivs and Landlock: it can't open any file or start a connection. As a service, it also has a filter for system calls (ADR 0042). The sensor never reads from it, and the kernel refuses what it sends | M3 |
| Another program of the same user | Reads the token or the stream from the server's memory | The server is not dumpable, so `ptrace` and `/proc/PID/mem` are closed to it | M3 |
| Another local user | Connects to the sensor | `SO_PEERCRED`: only the user it was started for gets an answer | M3 |
| A process, file or device that makes the sensor fail | Takes over a program with rights, or uses up the system's memory | A user of its own that is locked and owns nothing, six capabilities (four given up at the start), no IP sockets (netlink only to ask, ADR 0024), a filter for system calls, limits for memory, processor and threads; parsers are fuzzed | M3 |
| An attacker who took over the sensor | Puts a program of their own into the kernel | The rights for that are given up before anyone connects and before anything is read. The bytecode is part of the sensor, not a file that could be replaced | M4 |
| A local process that starts programs as fast as it can | Uses up the sensor's memory or processor | A buffer of fixed size; what doesn't fit is counted and dropped in the kernel; limits of the unit | M4 |
| An attacker who took over the sensor | Changes the audit rules, or switches auditing off | The sensor only joins the read-only group of the audit log (`CAP_AUDIT_READ`), and gives that right up before anyone connects. It has no `CAP_AUDIT_CONTROL` or `CAP_AUDIT_WRITE` (ADR 0027) | T1 |
| A local program that provokes or reports denials, or puts hostile bytes in a record | Floods the sensor, or breaks its parser or the display | At most 1,000 denials per second, the rest counted; records are parsed as bytes with limits and fuzzed; the same sanitizer as for file names | T1 |
| A program that takes the sensor's place | Feeds the server false or broken data | The socket is in a directory that only the owner of the sensor can write to; every message is verified, and the decoder and the model are fuzzed | M3 |
| Publishing a demo | Leaks personal data | Demo VM; allow-list redaction; a leak check that is independent of it (ADR 0041); CI privacy guard | M6 |
| A recording from somebody else, opened in the page | Uses up the memory of the browser, or attacks the page | At most 1 GiB unpacked; each message has a size limit and goes through the same reader and sanitizer as the live stream (ADR 0040) | M6 |
| The demo website | Loads or runs something from elsewhere | One static page with a security policy of its own: everything comes from the same website, and no text becomes HTML. A workflow that is only started by hand publishes it, with pinned actions | M6 |

## Accepted risks

- Whoever can read the token file (the same user, or root) sees the full stream, including
  information that is normally root-only. That is the purpose of the tool; it is stated here so
  nobody mistakes it for a sandbox.
- While the privileged sensor runs, every program of the user it was started for can connect to it directly, without
  the token, and see the same. `just sensor-down` ends that.
- Facts about the system leave out what identifies the machine and says nothing about its state: serial
  numbers, the machine ID and the host name are not read (ADR 0015).
- During development, `--allow-origin` admits the Vite dev server's origin. It is never on by default.
