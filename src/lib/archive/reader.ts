/** More bytes were read than the limit allows. */
export class StreamLimitError extends Error {}

/** One chunk after another, joined into a single array. */
function join(chunks: readonly Uint8Array[], length: number): Uint8Array {
  if (chunks.length === 1 && chunks[0].length === length) return chunks[0];
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk.subarray(0, Math.min(chunk.length, length - at)), at);
    at += chunk.length;
    if (at >= length) break;
  }
  return out;
}

/**
 * Reads a stream of bytes a piece at a time, without ever holding more than a piece in memory
 * beyond what is asked for. Every byte pulled counts against `maxBytes`: a stream that decompresses
 * into more than that throws `StreamLimitError`, which stops the reading (and so the download).
 */
export class ByteReader {
  private chunks: Uint8Array[] = [];
  private buffered = 0;
  private pulled = 0;
  private ended = false;

  constructor(
    private readonly source: ReadableStreamDefaultReader<Uint8Array>,
    private readonly maxBytes: number
  ) {}

  /** Bytes pulled from the stream so far. */
  get total(): number {
    return this.pulled;
  }

  private async pull(): Promise<void> {
    const { value, done } = await this.source.read();
    if (done) {
      this.ended = true;
      return;
    }
    this.pulled += value.length;
    if (this.pulled > this.maxBytes) throw new StreamLimitError('too much data');
    if (value.length > 0) {
      this.chunks.push(value);
      this.buffered += value.length;
    }
  }

  private async fill(count: number): Promise<void> {
    while (this.buffered < count && !this.ended) await this.pull();
  }

  private drop(count: number): Uint8Array {
    const taken: Uint8Array[] = [];
    let need = count;
    while (need > 0 && this.chunks.length > 0) {
      const chunk = this.chunks[0];
      if (chunk.length <= need) {
        taken.push(chunk);
        this.chunks.shift();
        need -= chunk.length;
      } else {
        taken.push(chunk.subarray(0, need));
        this.chunks[0] = chunk.subarray(need);
        need = 0;
      }
    }
    this.buffered -= count - need;
    return join(taken, count - need);
  }

  /** The next `count` bytes, or fewer when the stream ends first. */
  async take(count: number): Promise<Uint8Array> {
    await this.fill(count);
    return this.drop(Math.min(count, this.buffered));
  }

  /** The next `count` bytes without using them up. */
  async peek(count: number): Promise<Uint8Array> {
    await this.fill(count);
    const all = join(this.chunks, this.buffered);
    this.chunks = all.length > 0 ? [all] : [];
    return all.subarray(0, count);
  }

  /** Stops the stream, which stops the request behind it. */
  async cancel(): Promise<void> {
    try {
      await this.source.cancel();
    } catch {
      // the stream is already closed or failed
    }
  }

  /** Moves past `count` bytes and returns how many there were. */
  async skip(count: number): Promise<number> {
    let left = count;
    while (left > 0) {
      if (this.buffered === 0) {
        if (this.ended) break;
        await this.pull();
      }
      left -= this.drop(Math.min(left, this.buffered)).length;
    }
    return count - left;
  }
}

/** A stream over bytes that are already in memory, in pieces of 64 KiB. */
export function streamOfBytes(bytes: Uint8Array): ReadableStream<Uint8Array> {
  const piece = 64 * 1024;
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.subarray(at, at + piece));
      at += piece;
    },
  });
}
