# 15. Facts: what isn't a file travels in groups

- Date: 2026-12-16
- Status: Accepted. Details the facts of [ADR 0004](0004-protocol-flatbuffers.md), amends the threads of
  [ADR 0005](0005-concurrency-asio-coroutines.md)

## Context

M2 brings memory, processors, interrupts, sensors, the battery, kernel settings and system images: about
600 values from 200 small files in `/proc` and `/sys`. Nearly all are readable without privileges.
Three observations on the development machine shape the design:

- The kernel doesn't announce changes in these files, so they have to be read again and again.
- Most reads take microseconds. Some sensors ask a device: the Wi-Fi card took up to 2 seconds.
- Many values are counters (time a processor was busy, pages read). Only their growth says something.

## Decision

- **Groups.** A `FactGroup` is everything one reader found at one moment: "memory", "sensors". A group in a
  frame replaces the group of that name. So nothing has to say that a fact is gone, for example when a
  charger is unplugged: the next group just lacks it. An unchanged group is not sent.
- **A fact is `item`, `key` and a value.** The item is the thing it is about (`cpu3`, `nvme Composite`), or
  empty. The value is a number with a unit, or text. A client can show a fact it has never heard of.
- **Counters are sent as they are**, with the time they were read. Whoever shows them computes the rate.
  Every client gets the right rate that way, even if it missed frames, and a recording loses nothing.
  A group with counters is sent every time, so that a rate can drop to zero.
- **The collector doesn't judge.** Whether `kptr_restrict = 0` is a weakness is an opinion that may change. A
  recording holds the value; the browser holds the opinion.
- **What only identifies the machine is not read**: serial numbers (of batteries and disks), the machine ID, the
  host name. They say nothing about the state of the system.
- **Two threads of their own**, one for the values that change all the time (every second), one for
  settings and sensors (every 10 seconds). A slow sensor then delays neither the processor load nor the
  files. They are plain `std::jthread`s that sleep on a condition variable with a `stop_token`.
- **Readers take a root directory** and open every path with `openat2` and `RESOLVE_IN_ROOT`. Tests point them
  at a made-up `/proc`, in which even absolute symlinks stay inside.

## Alternatives considered

- **A typed table per topic** (`Memory { available: double; … }`): checked by the compiler, but every new
  value changes the schema, the encoder, two readers and the recordings. Files and processes keep typed
  columns, because there are many of them.
- **Changes of single facts**: smaller frames, but they need a way to delete facts and to keep them
  apart by item. Most values in a fast group change every second anyway.
- **Rates computed in the collector**: simpler to show, but wrong for a client that skipped frames.
- **Asio timers on the filesystem thread**: no new threads, but reading `/sys` blocks, and no event loop
  can change that. The files would stand still while a sensor answers.
- **Notifications instead of polling**: they exist for a few of these values (pressure triggers, udev,
  SELinux netlink). Worth it once one of them has to be shown at once.

## Consequences

- An idle city is no longer silent: one frame of about 20 KB per second. Reading and encoding take 0.3% of one
  processor (measured with 16 processors and 1,400 facts).
- A recording grows by about 70 MB per hour even if nothing happens. It compresses to a seventh of that. If it
  ever matters, the place to save is repeating only the facts that changed.
- The shutdown can take up to 2 seconds if a sensor is just being read.
- Reading `/sys` needs no privileges today. In M3 the readers move into the sensor with the other sources.
