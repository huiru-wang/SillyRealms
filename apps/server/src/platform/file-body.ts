import type { FileHandle } from 'node:fs/promises';
import { Readable } from 'node:stream';

type ByteRange = { start: number; end: number };
export type FileDownload = {
  body: ReadableStream<Uint8Array>; filename: string; size: number;
  identity?: string;
  range?: ByteRange | 'unsatisfiable';
};

function byteRange(header: string, size: number): ByteRange | 'unsatisfiable' {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || !size) return 'unsatisfiable';
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start > end || start >= size ? 'unsatisfiable' : { start, end };
}

export function downloadFile(file: FileHandle, size: number, filename: string, signal?: AbortSignal,
  header?: string, cleanup?: () => Promise<void>): FileDownload {
  const range = header ? byteRange(header, size) : undefined;
  const stream = file.createReadStream({
    autoClose: true, signal, highWaterMark: 64 * 1024, ...(typeof range === 'object' ? range : {}),
  });
  if (cleanup) stream.once('close', () => { void cleanup().catch(() => {}); });
  const body = Readable.toWeb(stream, {
    strategy: { highWaterMark: 64 * 1024, size: (chunk: Uint8Array) => chunk.byteLength },
  }) as ReadableStream<Uint8Array>;
  return { body, filename, size, range };
}
