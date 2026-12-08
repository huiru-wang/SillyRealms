import {maxReadingStyleBytes} from '@sillyrealms/sdk/reading-style';
import {crc32} from 'node:zlib';
import {fromBufferPromise} from 'yauzl';
import {MAX_THEME_CSS, MAX_THEME_MANIFEST, MAX_THEME_ZIP} from '@sillyrealms/sdk/theme-style';

export async function readThemeZip(bytes: Uint8Array) {
  if (bytes.byteLength > MAX_THEME_ZIP) throw Error('主题压缩包过大');
  const zip = await fromBufferPromise(Buffer.from(bytes), {lazyEntries: true, strictFileNames: true});
  const files = new Map<string, Buffer>();
  let folder: string | undefined;
  let sawDirectory = false;
  try {
    if (zip.entryCount > 4) throw Error('主题包仅支持 manifest.json、theme.css 和可选的 reading.css');
    for await (const entry of zip.eachEntry()) {
      const isDirectory = entry.fileName.endsWith('/');
      const path = /^(?:([a-z][a-z0-9-]{0,63})\/)?(manifest\.json|theme\.css|reading\.css)?$/.exec(entry.fileName);
      const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
      if (
        !path ||
        (!path[1] && !path[2]) ||
        entry.isEncrypted() ||
        (mode && mode !== (isDirectory ? 0o040000 : 0o100000))
      )
        throw Error('无效的主题 ZIP 条目');
      const dir = path[1] ?? '';
      if (folder !== undefined && folder !== dir) throw Error('主题包文件须位于同一目录');
      folder = dir;
      if (isDirectory) {
        if (sawDirectory || entry.uncompressedSize) throw Error('无效的目录');
        sawDirectory = true;
        continue;
      }
      const file = path[2]!;
      const limit = file === 'reading.css' ? maxReadingStyleBytes : file === 'theme.css' ? MAX_THEME_CSS : MAX_THEME_MANIFEST;
      if (files.has(file) || entry.uncompressedSize > limit) throw Error('主题文件重复或过大');
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > limit) throw Error('主题文件过大');
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      if (size !== entry.uncompressedSize || crc32(data) !== entry.crc32) throw Error('主题文件校验失败');
      files.set(file, data);
    }
  } finally {
    zip.close();
  }
  const manifest = files.get('manifest.json'), css = files.get('theme.css');
  if (!manifest || !css) throw Error('缺少 manifest.json 或 theme.css');
  const decoder = new TextDecoder('utf-8', {fatal: true});
  return {folder, manifest: decoder.decode(manifest), css: decoder.decode(css), reading: files.get('reading.css')};
}
