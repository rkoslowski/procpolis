# 6. Transport security for the localhost WebSocket

- Date: 2026-12-15
- Status: Accepted. [ADR 0038](0038-models-from-a-worker.md) allows one Trusted Types policy, for the worker that builds the houses

## Context

The stream shows information that is normally root-only: every process, its credentials, open
files, sockets. A localhost port is reachable by every local user and process, and also by every
website open in the user's browser (cross-site WebSocket hijacking, DNS rebinding). File and
process names inside the stream are attacker-controlled.

## Decision

- Bind to `127.0.0.1` only.
- **Token**: 256 bits from `getrandom`, written to `$XDG_RUNTIME_DIR/procpolis/token` (mode 0600).
  The server prints `http://127.0.0.1:PORT/#t=<token>`. The fragment never reaches the server or
  its logs. The page removes it from the address bar with `history.replaceState` and sends it as
  the first WebSocket message. The server compares in constant time and closes the connection if
  no valid token arrives within 5 seconds.
- **Origin check** on every WebSocket upgrade (against cross-site WebSocket hijacking): it must be
  the server's own origin (`http://127.0.0.1:PORT` or `http://localhost:PORT`); a missing Origin
  is rejected too. A dev-only `--allow-origin` flag admits the Vite dev server, and it accepts
  loopback HTTP origins only.
- **Host check** (against DNS rebinding): `127.0.0.1:PORT` or `localhost:PORT` only.
- **Static files** from one directory, read into memory at startup, so a request path is only a
  key into a fixed map and path traversal has nothing to reach. Responses carry a Content
  Security Policy (`default-src 'self'; connect-src 'self' ws://127.0.0.1:PORT
  ws://localhost:PORT; object-src 'none'; base-uri 'none'; form-action 'none';
  frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'`),
  `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
- **Inbound messages**: at most 4 KiB, FlatBuffers-verified (ADR 0004).
- **Browser**: names are decoded with a non-fatal `TextDecoder`, control and bidi characters are
  shown as visible escapes, lengths are clamped, and text reaches the page only through
  `textContent` or SDF text. ESLint forbids `innerHTML`.
- The threat model lives in `docs/security/threat-model.md`.

## Alternatives considered

- **Token in the query string**: ends up in logs and browser history.
- **Token in a cookie**: needs a login flow and still needs the Origin check.
- **Unix socket only**: browsers can't connect to one.
- **TLS on localhost**: certificate handling for little gain, since the traffic never leaves the machine.

## Consequences

- Anyone who can read the token file (the same user, or root) can see the full stream. The threat
  model states this openly.
- Each start of the server makes a new token. So the page connects again by itself when only the connection broke (added on 2026-12-24),
  but after a restart of the server it needs the new link. That is what makes trying again safe: while the server is gone, another
  program can take its port, but the token that the page sends there opens nothing anymore. Tokens that outlive the server would
  need a proof that the other side is really ours.
- Development with Vite needs the explicit `--allow-origin` flag; it must never be the default.
