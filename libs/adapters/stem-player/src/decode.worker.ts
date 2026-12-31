import type { AudioIndex, AudioInfo } from '@tempodojo/core-songlab';
import wasmUrl from './codec/decoder.wasm?url';
import { PIECE_FRAMES } from './types';
import { NOT_LOADED, openCodec, UNREADABLE } from './wasm-codec';

export type Probe = { format: AudioInfo['format']; frames: number; index: AudioIndex };
export type Command = { type: 'open'; size: number; index?: AudioIndex } | { type: 'read'; piece: number };
type Request = { id: number } & (Command | { type: 'window'; data?: Uint8Array });
export type Reply = { id: number } & (
  | { type: 'window'; offset: number; length: number }
  | { type: 'ready'; probe: Probe }
  | { type: 'pcm'; pcm: Int16Array }
  | { type: 'failed'; message: string }
);

export function installDecoderWorker(send: (reply: Reply, transfer?: Transferable[]) => void) {
  let codec: Awaited<ReturnType<typeof openCodec>>;
  let active = 0;
  let supply: ((bytes?: Uint8Array) => void) | undefined;
  const signal = new AbortController().signal;

  function read(offset: number, length: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      supply = bytes => bytes ? resolve(bytes) : reject(new Error(UNREADABLE));
      send({ id: active, type: 'window', offset, length });
    });
  }

  return async (msg: Request) => {
    const { id } = msg;
    if (msg.type === 'window') {
      if (active === id) {
        supply?.(msg.data);
        supply = undefined;
      }
      return;
    }
    active = id;
    try {
      if (msg.type === 'open') {
        const response = await fetch(wasmUrl).catch(() => undefined);
        if (!response?.ok) throw new Error(NOT_LOADED);
        codec = await openCodec(new Uint8Array(await response.arrayBuffer()), { size: msg.size, read }, signal, msg.index);
        const { format, frames, index } = codec;
        send({ id, type: 'ready', probe: { format, frames, index } });
      } else {
        const pcm = await codec.range(msg.piece * PIECE_FRAMES, PIECE_FRAMES, true, signal);
        send({ id, type: 'pcm', pcm }, [pcm.buffer]);
      }
    } catch (error) {
      send({ id, type: 'failed', message: error instanceof Error ? error.message : UNREADABLE });
    }
  };
}

if (typeof self !== 'undefined' && typeof document === 'undefined') {
  const scope = self as unknown as Worker;
  const receive = installDecoderWorker((reply, transfer = []) => scope.postMessage(reply, transfer));
  scope.onmessage = event => { void receive(event.data); };
}
