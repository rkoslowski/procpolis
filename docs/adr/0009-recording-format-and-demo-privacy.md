# 9. Recording format and privacy of public demos

- Date: 2026-12-15
- Status: Accepted. [ADR 0014](0014-recordings.md) replaces the format. Changed 2026-12-25: the first public demo is Fedora Cloud, not Bluefin

## Context

Recordings serve three purposes: regression tests, demos, and a hosted portfolio demo that needs
no live machine. A recording of a real machine contains personal data: home and project paths,
user names, command lines (which often contain secrets) and remote IP addresses.

## Decision

- **Format (`.ppr`)**: a header (magic, schema hash, start time), then size-prefixed FlatBuffers
  frames, a keyframe every 10 seconds or 4 MB, and a footer index of keyframe offsets. Seeking jumps
  to the nearest keyframe and applies the following frames.
- The server records as a lossless subscriber. If the disk stalls, it degrades like a slow client
  and writes a gap marker.
- The hosted demo is static (GitHub Pages): the browser's RecordingSource fetches a gzip-compressed
  recording and feeds the same decoder as the live WebSocket.
- **Privacy**:
  - Public recordings come from a **demo VM** with a staged scenario, never from the personal machine.
    The first public demo (M6) is Bluefin's `/usr`, which is public image content.
    *Changed 2026-12-25:* it is Fedora Cloud 44 with a few programs (`tools/demo/`). The image is 0.6 GB instead of 3.4 GB, it starts without
    being installed first, and its recording is only 2.4 MB, so the website loads quickly. It has no desktop and only one ship.
  - Every public recording also goes through **`procpolis-redact`**: paths are kept only if they
    match an allow-list and replaced by hashed placeholders otherwise; command lines are reduced to
    the argv[0] basename; users become placeholders; IP addresses become a prefix or a country.
  - A **leak check** fails the redaction if the output contains anything from a deny-list
    (user name, host name, home path).
  - `recordings/` is git-ignored. CI rejects `.ppr` files outside `tests/fixtures/`, and fixtures
    are generated from synthetic trees.
- Public recordings are published as release assets, not committed to git.
- **The website is one page: the city itself** (added 2026-12-25). `pages.yml` takes `demo.ppr.gz` from the newest release, builds the page
  with it, looks at it in a browser and puts it online. It runs only when somebody starts it. The page has to come with its own copy, because
  a browser may not read the files of a release from another website. A visitor downloads about 3 MB.
  - GitHub Pages sends no headers of ours, so the security policy is in the page itself, without the WebSocket.
  - A card says what one sees, and what a virtual machine lacks: temperatures, a battery and installed apps.
  - The video is a file of the release, too. The website doesn't need it, because it plays the same film live.

## Alternatives considered

- **Recording the personal machine and relying on redaction alone**: more authentic, but a single
  redaction bug leaks personal data.
- **A synthetic stream generator only**: no privacy risk, but less authentic, and the generator
  costs time. A small generator still exists for performance tests (M1).
- **Plain JSON lines**: readable, but large and slow to decode.

## Consequences

- The redaction tool is a security feature: allow-list based, tested and fuzzed.
- The demo VM is set up in M6, before the first public recording.
- Schema evolution (ADR 0004) must keep old recordings replayable.
