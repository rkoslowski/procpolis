# 26. File labels are interned and sent as a dictionary; ACLs and attribute names as sparse tables

- Date: 2026-12-18
- Status: Accepted. Builds on [ADR 0004](0004-protocol.md) (column batches).

## Context

Track T1 starts with what the extended attributes of a file say about its security: the **SELinux label** (who may touch it,
and which domain a program enters), **POSIX ACLs** (rights beyond owner, group and others) and **other attributes** (anything
programs store there). Measured on the development machine: all 200,775 entries of `/usr` have a label, but only 385 distinct
ones, such as `system_u:object_r:bin_t:s0`; no file there has an ACL; 11 have capabilities. Reading a label costs about as
much as the `statx` the scanner already makes: about half a second more per 200,000 files on one thread.

A label is about 27 bytes. As a plain text per file, it would add 8 MB to a keyframe of 300,000 files, and 19 MB of strings
to each process that keeps the model. In the full city of 2.1 million entries, ten times as much.

## Decision

**The scanner makes one `llistxattr` per entry**, then reads only what is listed: always the label, ACLs and capabilities
when they are there. Without the list, every file would cost a failed `getxattr` per kind of attribute.

**Values of other attributes are never read, only their names.** They can hold anything, such as the address a file was
downloaded from (`user.xdg.origin.url`), and nothing in the city needs them.

**A label is interned** (`proto::Label`): each process keeps each text once, and a file holds a pointer. Equal texts have the
same pointer, so comparing labels compares pointers. A process keeps at most 65,535 labels and 4 KiB per label; beyond that,
files show no label.

**On the wire, labels are a dictionary per message**: `FsCreates.labels` holds a number per entity (0 for none), and
`label_offsets` with `label_names` the texts it points to, each once. So frames stay independent of each other, as ADR 0003
wants, and a keyframe part carries a few hundred labels instead of thousands of copies. The browser interns them again.

**ACLs and attribute names are sparse tables** (`FileAcl`, `FileXattrs`), by entity ID, like `FileCapabilities`: almost no
file has any. The sensor's `Entry` and `Listing` carry all three in one table, `Extras`, absent when empty.

**What the city shows**, still plain (ADR 0023): two lenses, and everything else in the inspector.
- *SELinux file labels* colors what matters for security, not each of the 385 types: files the policy has no rule for
  (`unlabeled_t`, `file_t`, `default_t`), entry points of confined programs (`*_exec_t`), and container content.
- *ACLs and extended attributes*: files with extra rights, folders that hand rights down, files with other attributes.

## Alternatives considered

| Option | Why not |
| --- | --- |
| **A text column of labels** | 27 bytes per file in every keyframe and in every copy of the model |
| **Labels as entities** with IDs, sent once | Frames would depend on earlier ones, and the model would have to track which labels a client knows. A dictionary per message costs a few KiB and needs no state |
| **Only the type** (`bin_t`) | Loses the categories of containers (`s0:c1,c2`), which tell containers apart |
| **libselinux and libacl** | Two more dependencies to read one attribute and parse 8-byte entries |
| **`getxattr` for each kind without `llistxattr`** | Three failing calls per file instead of one listing |

## Consequences

- The scan makes two more system calls per entry. On this machine the label read adds about as much time as the `statx`.
- Keyframe parts are sized as if every file had its own label, so they come out smaller than they could be.
- The recording `tests/fixtures/labels.ppr` has labels, ACLs and attributes; the older ones stay unchanged and readable.
- Labels name the policy's types, not people. Attribute names can say which program touched a file; values never leave the
  machine.
