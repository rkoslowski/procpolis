import { pack, type Order } from './numbered';

// Runs in a Web Worker: builds the models that Workshop orders, one after the other.

self.addEventListener('message', ({ data }: MessageEvent<Order>) => {
  const parcel = pack(data);
  const transfer = [...parcel.attributes.map(({ array }) => array.buffer), parcel.index.buffer];
  self.postMessage(parcel, { transfer });
});
