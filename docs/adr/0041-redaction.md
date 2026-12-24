# 41. Redaction: what may stay is listed, everything else gets a number

- Date: 2026-12-24
- Status: Accepted. Carries out and in one point changes [ADR 0009](0009-recording-format-and-demo-privacy.md) (numbers instead of hashes)

## Context

A recording can only be shared if nobody can read from it who made it, and on what. Since ADR 0009, recordings have grown: control groups,
units, sockets, labels, denials, containers, networks. The next field will come too, and must not slip through.

## Decision

`procpolis-redact INPUT OUTPUT` (`just redact`) writes a second recording.

- **It reads every frame into the structs that the program uses, changes them, and writes a new message.** What the program doesn't know can't be
  copied by accident, such as fields of a newer schema or bytes between the tables.
- **An allow-list decides, field by field.** Paths go through a tree of known folders (`public_paths.cpp`): everything in `/usr` except
  `/usr/local` and `/usr/src`, and single names elsewhere, such as `/home/*/Documents`. Facts go through a list of groups and keys (`facts.cpp`). A
  group that is not on it is left out, and the tool names it.
- **Programs and units keep their names if the distribution has a file with that name.** These names are collected in a first pass.
- **Everything else becomes `name-1`, `name-2`, …**, always the same for the same text, so that a process still belongs to its file. ADR 0009
  wanted hashes. A number is better: whoever guesses a name can compare it with a hash, but not with a number.
- **An extension stays if it is a common one**, because the color of a building comes from it.
- **Addresses keep one byte (IPv4) or two (IPv6).** Of a command line, only the name of the program stays.
- **A text that may stay is still checked for its form**: with a hardware address, an IP address, a UUID, a serial number or an `@` in it, it is
  replaced.
- **The leak check knows nothing of these rules.** It reads each finished message again and looks for the name of the user, the name of the
  computer, the people in the recording, and every `--deny WORD`. If it finds one, there is no output. It says where it was, but not the word.
- **The code names every field of the structs that have texts** (structured bindings). Whoever adds a field gets an error from the compiler there, and has to decide.

## Alternatives considered

- **Changing the bytes in place**: faster, but texts of another length don't fit, and unknown fields would stay.
- **A deny-list alone**: it only finds what somebody thought of.
- **Redacting in the recorder**: then the private recording for oneself would lose its names too.

## Consequences

- What stays: sizes, times, numbers of users and processes, ports, and the hardware (models from the public databases, the version of the
  firmware). Someone who knows a computer well could recognize it. So the rule of ADR 0009 holds: public recordings come from the demo VM,
  and the redaction is the second safeguard.
- Who read which file stays too, but both have lost their names if they were private.
- A computer with a common name, such as that of its distribution, fails the leak check. `--keep NAME` allows it, on purpose by hand.
- A new group of facts is missing in redacted recordings until it is on the list.
