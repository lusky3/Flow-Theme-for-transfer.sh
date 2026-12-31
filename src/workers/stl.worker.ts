import { readMesh, transferables } from '../lib/model/codec';

self.addEventListener('message', (event: MessageEvent<Uint8Array>) => {
  const reply = readMesh(event.data, 'stl');
  self.postMessage(reply, { transfer: transferables(reply) });
});
