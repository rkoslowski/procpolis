# 25. Sockets are entities; who holds them and the pipes comes from the processes

- Date: 2026-12-18
- Status: Accepted. Builds on [ADR 0003](0003-event-model.md) (entities) and [ADR 0024](0024-netlink.md) (netlink).

## Context

M5 shows how programs talk: TCP and UDP to other computers, Unix sockets to programs on this one, and pipes between the
commands of a shell. Measured on the development machine: 43 TCP sockets (10 listening), 25 UDP, about 1,400 Unix sockets and
426 ends of pipes. Three questions matter: which doors are open to the network, who talks to whom, and how well a connection
goes.

The kernel lists sockets through **sock_diag**, the netlink family that `ss` uses: one request per kind, one message per socket,
with `tcp_info` (round trip, retransmissions, bytes) for TCP and the peer of each Unix socket. It does not say which process
holds a socket. Only `/proc/PID/fd` does: a link `socket:[4711]` there means the process holds the socket with inode 4711. The
same is true for pipes, which the kernel lists nowhere else.

## Decision

**Sockets are entities** with IDs from the model, like processes: the table `Socket`, sent when it is new or different, and
`socket_ends` when it is closed. Key is the inode, which is unique while the socket exists; the model checks the kind as well.
The sensor reads all sockets every two seconds (about 5 ms here) and sends them as one list; the model compares.

**Holders are not part of a socket.** Each process's `Activity`, which the sensor already reads from `/proc/PID/fd`, now also
lists the inodes of its sockets and pipes. The browser joins both: the holders of a socket are the processes whose list has its
inode, and a pipe is an inode that one or more processes have. That join is presentation, like the layout (ADR 0008), so the
model doesn't have to follow every change of a holder.

**Pipes are no entities at all.** They exist only as inodes in activities. Which end reads and which writes is left out: that
would mean one more file per open pipe (`fdinfo`).

**The peer of a Unix socket is an inode**, not an ID, so the model needs no links between sockets. A connection that a listening
socket accepted has the same name as the listener. So the clients of the display (Wayland) are the holders of the peers of the
sockets named `wayland-0`.

**What the city shows**, still as plain blocks (ADR 0023), in the City gates:
- *Doors*: listening TCP sockets and UDP sockets without a fixed other end. A door on any address is open to every network
  (red), one on the loopback only to this computer (green).
- *Connections*: the other TCP and UDP sockets, as tall as what they carried.
- *Local sockets*: one block per listening Unix socket, with the processes connected to it; one for those without a name.
- *Pipes*: one block per group of processes that share pipes, and one for pipes that only one process holds.

## Alternatives considered

| Option | Why not |
| --- | --- |
| **`/proc/net/tcp`, `udp`, `unix`** | Text to parse, no `tcp_info`, no peers of Unix sockets; `ss` left it behind |
| **Holders in the socket**, joined by the model | The model would have to compare every holder on every pass, and send a socket again when a process forks. The browser can join in microseconds |
| **The sensor walks `/proc/*/fd` for sockets** (`ss -p`) | Reads the same links a second time; the process reader already does |
| **Pipes and sockets as facts** | 1,400 items with texts, re-sent as whole groups; and the browser would have to parse the holders out of texts |
| **Raw sockets and netlink sockets** | No row asks for them yet; raw sockets come with T6 if ever |

## Consequences

- Holders lag behind: a process's activity is read again only when it did something, or every few seconds. A new connection
  can show without a holder for that long.
- Without its rights (`just run` alone), the sensor sees only the open files of the user's own processes, so the doors of system
  services have no holder. `just sensor-up` fills them in.
- The recording `tests/fixtures/network.ppr` has sockets and pipes; the older ones stay unchanged and readable.
- Addresses and ports of connections are details of a real network, like those of ADR 0024. The redaction tool (M6) has to
  reduce them.
