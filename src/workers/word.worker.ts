import { convertWord } from '../lib/office/wordCodec';

self.addEventListener('message', (event: MessageEvent<Uint8Array>) => {
  void convertWord(event.data).then((reply) => {
    self.postMessage(reply);
  });
});
