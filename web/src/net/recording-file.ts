/** Larger ones would fill the memory of the browser. */
const MAX_BYTES = 2 ** 30;

const isCompressed = (bytes: Uint8Array): boolean => bytes[0] === 0x1f && bytes[1] === 0x8b;

/** Unpacks gzip. Stops at `most`, because a small file can become a huge one. */
async function unpack(bytes: Uint8Array<ArrayBuffer>, most: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    length += value.length;
    if (length > most) {
      await reader.cancel();
      throw new Error('too large');
    }
    chunks.push(value);
  }
  const all = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

/** The bytes of a recording, unpacked if it is compressed with gzip. Throws if that isn't possible. */
export async function readRecording(file: Blob, most = MAX_BYTES): Promise<Uint8Array> {
  if (file.size > most) {
    throw new Error('too large');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return isCompressed(bytes) ? unpack(bytes, most) : bytes;
}
