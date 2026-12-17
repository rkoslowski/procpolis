# 21. Starts and ends are pulses, and a reason to look

- Date: 2026-12-17
- Status: Accepted. Puts into practice what [ADR 0003](0003-event-model.md) said about pulses, amends
  [ADR 0017](0017-processes.md) (looking only twice a second).

## Context

The kernel now reports every process that begins and ends ([ADR 0020](0020-ebpf.md)). Everything in the stream so far is
state: what is true until it changes. A program that ran for 5 ms never was part of a state that anybody saw, but it did
happen. The city has to show it, without giving up what keyframes, replay and the tests rely on.

## Decision

**A frame can say what happened since the last one** (`Pulses` in the schema): programs that started, with their
file and the process they were made from, and processes that ended, with their last program, how they ended and how long they
lasted. Pulses never change the state. A keyframe has none, so whoever joins later, or jumps in a recording, misses them and
nothing else.

**/proc remains the truth about who is there.** The state never follows from an event. An event is the reason to look:

| What happens | What the sensor does |
| --- | --- |
| A process begins or starts a program | Looks at it after 100 ms, if it is still there |
| A process ends that had been looked at | Looks again after 20 ms: it is gone, or a zombie |
| One begins and ends before that | Nothing. It only was a pulse |

One thread listens and looks, so what it says is in the right order. A process that has ended can't come back because
an older message arrives late.

**A pass can be partial.** Then it says something about some processes and nothing about the others. It has no numbers about
usage, because those are compared from one pass to the next, for everyone at the same time.

**The sensor keeps a book** of which program every process runs, because the kernel doesn't say whose end it is. If events are
missing, the book is thrown away: no answer is better than a wrong one.

**Not every end is told.** Shells make copies of themselves for every pair of brackets. Such a copy never
started a program, so its end is left out, unless a signal ended it: that is how the helper of a browser crashes.

**At most 1,000 pulses per frame**, and the others as a number. What the kernel couldn't store counts too. So the city can
say that something is missing, but never has to guess.

**The fact `lives/watched`** says whether anyone listens at all. Without it, a city in which no program starts would look the
same as one in which nobody can see it.

## Alternatives considered

- **Short-lived processes as entities**: they would appear in one frame and end in the next. Thousands of IDs for nobody
  to click on, and a figure takes longer to draw than they live.
- **The state from events, without looking**: one missed event, and somebody lives on forever. Everything that the
  figures show would have to be read anyway.
- **Looking at once instead of after 100 ms**: ten times as many looks in a build, each about 0.1 ms, at processes that
  are gone right after. The beam in the city doesn't wait for it.
- **Counters instead of single events**: smaller, but then nobody knows which ones failed, and how long they took.
- **A time for each pulse**: a frame is 33 ms long, which is as exact as the eye. The order within a frame isn't in there
  either. Can be added later.

## Consequences

- A client that falls behind gets a keyframe, and with it loses the pulses in between. It isn't told how many.
- A program that was just built can start before the city knows its file. Then it is reported by its path.
- In a virtual machine with 250 processes, 26 programs per second raise the cost of the sensor from 0.73% to 0.99% of one
  processor, and that of the server from 0.09% to 0.33%. In a storm of 1,000 programs per second, nothing was lost, and
  the sensor used 1%.
- A build of Procpolis itself (92 steps, 14 at a time), counted by the kernel's own tracing at the same time: 375 programs
  started, and 375 are in the recording. Played to a browser in a city of 74,000 files, every frame was drawn
  in time (60 per second), also with several hundred programs per second.
- Recordings grow with it: a storm of 6,000 programs takes about 0.9 MB.
