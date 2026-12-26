import { getMimeType } from 'hono/utils/mime';

const mediaTypes: Record<string, string> = {
  svg: 'image/svg+xml', gif: 'image/gif',
  ts: 'text/plain', tsx: 'text/plain', jsx: 'text/plain',
  wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  m4a: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg', mp4: 'video/mp4', m4v: 'video/mp4',
  mov: 'video/quicktime', ogv: 'video/ogg', webm: 'video/webm',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject',
};

export function mediaType(filename: string): string {
  const extension = filename.split('.').at(-1)!.toLowerCase();
  if (Object.hasOwn(mediaTypes, extension)) return mediaTypes[extension]!;
  const type = getMimeType(filename);
  return typeof type === 'string' ? type : 'application/octet-stream';
}
