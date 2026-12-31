import { readSheetFile } from '../lib/office/sheetCodec';

self.addEventListener('message', (event: MessageEvent<Uint8Array>) => {
  void readSheetFile(event.data).then((reply) => {
    self.postMessage(reply);
  });
});
