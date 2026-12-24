# 38. Models are built in a worker

- Date: 2026-12-24
- Status: Proposed. The page is ready for it. The server still forbids it, because that needs a change of the security policy of
  [ADR 0006](0006-transport-security.md)

## Context

A house near the camera is a model that code builds when it is needed for the first time (ADR 0033). A large one takes 25 to 50 ms,
but a picture may take only 16.7 ms. So the city stuttered in every flight. A limit of 5 ms per picture didn't help, because one model
can't be interrupted.

## Decision

**A Web Worker builds the models** (`scene/kit/worker.ts`). Each model has a number that says all about it (`scene/kit/numbered.ts`). The page
sends the number and gets plain arrays back, which change hands without being copied. Until then the file stays a box, as before. At most
eight models are on order, because the camera moves on.

**The policy of the server allows this one worker.** It says `trusted-types 'none'` today, which also forbids starting a worker. It would become
`trusted-types procpolis-worker`: the page may create one policy with that name, once. Ours can only give the address of our
own worker. It can't make HTML or scripts from text, so `innerHTML` and the like still throw. `default-src 'self'` still allows only
files from our own server.

**Without a worker, the page builds the models itself**, for 5 ms per picture as before, and says so in the console.

Two more changes need no permission: only what really changed is sent to the graphics card (`scene/slots.ts`), and shadows are drawn
again at most about eight times per second.

## Alternatives considered

- **Building in small steps on the page**: no new permission, but every model would have to be written so that it can pause.
- **Building all models at the start**: there are thousands of possible houses, and only a few hundred are kept.
- **Leaving out `require-trusted-types-for`**: allows far more than one worker.

## Consequences

- Whoever can already run code in the page before ours could create the policy first. Such code could do harm without it, too.
- The worker is a second file of about 220 kB, because it contains the parts of Three.js for geometry.
- A house can appear a few pictures later than before.

## Measured

Flights of 10 seconds, low over a made-up city with 300,000 files, in real browser windows on a hidden display, with a Radeon 780M. The numbers are the
pictures that took longer than 25 ms, of about 560. One of them is always the jump at the start.

| | Before | Without a worker | With a worker |
| --- | --- | --- | --- |
| Firefox | 20 | 13 | 2 |
| Firefox, sharp screen (pixel ratio 2) | 24 | not measured | 6 |
| Chromium, sharp screen | 13 | 8 | 3 |

In Chromium without a window: 12 before and 3 with a worker, and with a million files 13 and 2. In the real app, with the new policy only in the test
browser, the worker built all 91 models without an error.

Without a window, Firefox had more than 200 late pictures of 900, before and after. That is the test and not the city: Firefox has to be
measured in a real window.
