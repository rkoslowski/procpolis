import { Builder } from 'flatbuffers';

import { Auth } from './generated/procpolis/proto/auth.js';
import { Body } from './generated/procpolis/proto/body.js';
import { Message } from './generated/procpolis/proto/message.js';

/** The first message on every WebSocket: proves that the page knows the token. */
export function encodeAuth(token: string): Uint8Array {
  const builder = new Builder(128);
  const auth = Auth.createAuth(builder, builder.createString(token));
  const message = Message.createMessage(builder, Body.Auth, auth);
  // Size-prefixed with the "PPOL" identifier, exactly like the server's messages (ADR 0004).
  Message.finishSizePrefixedMessageBuffer(builder, message);
  return builder.asUint8Array();
}
