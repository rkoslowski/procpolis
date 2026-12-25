# 40. Replay in the browser

- Date: 2026-12-24
- Status: Accepted. Builds on [ADR 0014](0014-recordings.md). Changed 2026-12-25: a jump leaves the houses where they are

## Context

A recording holds the same messages as the live stream. The demo website needs to play one without a server, and whoever
recorded something wants to look at it again.

## Decision

- **The page plays a recording as another source of the stream** (`RecordingSource`). Everything behind it is the code of the live city.
- **It opens a file from the computer, or the one it was built with.** `/#replay` asks for a file; it is read in the browser and sent
  nowhere. A website is built with `VITE_RECORDING=<address>`. Both can be compressed with gzip, up to 1 GiB unpacked.
- **The index is made when the file is opened**, from the size prefixes, ticks and times. No footer is needed, and a recording that was cut
  off plays up to its last whole message.
- **A jump goes to the last complete keyframe before that time**, then through all changes up to it. A jump forward without a keyframe in
  between only applies the changes.
- **A jump compares instead of starting over** (since 2026-12-25). Within a recording, an entity keeps its ID. So whoever is in both times keeps
  its house, and only what is different comes or goes (`beginJump()` and `endJump()` of `FsStore`).
- **The city of a recording is planned with its last state** (since 2026-12-25). Then the page goes to the start, and what comes later has its plots
  already. Otherwise a build that needs more room would move half of the city.
- **After that, nobody moves** (since 2026-12-25, `isSteady` of `Updater`). Before, one more note in a full folder laid out the whole home folder
  again, and during a build that happened more than once per second. For this, the folders of the last state stay for the whole recording,
  empty until they come (`endJump(staying)`). There are two prices. The page shows an empty district for a folder that doesn't exist yet. And
  a file that is gone again at the end has no house if its folder has no free plot: in the demo at most 4 of 39,000, each for a moment.
- **It begins with the complete city**: when all files have been read for the first time, not while they come in.
- **Keyframes in the middle are skipped while playing**, because they contain what the page already has (invariant 2 of ADR 0003). After a gap
  in the ticks they are used.
- **The time of the city is that of the recording.** What was started "in the last minute" doesn't get older while it is paused. After a jump,
  everything that just happened is forgotten, or the past would show the future.
- **An older schema is fine**, another version of the protocol is not. A live server needs the same schema, because it comes from the
  same build as the page.

## Alternatives considered

- **Replay by the server** (`procpolis-server --replay`): no new code in the page, but no website without a server, and jumps would need
  messages from the page to the server, which has none today.
- **Loading only parts of the file** (HTTP ranges): faster to start, but it doesn't work with compression, and the first keyframe is most of the
  file anyway.

## Consequences

- The whole recording is in memory, next to the city.
- Files that are neither in the last state nor where one jumps from can still stand elsewhere in their folder after a jump. If more than an
  eighth of all files is different, the city is laid out anew.
