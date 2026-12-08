import {publishStyleFile} from '../../infrastructure/publish-style-file.js';
import {createHash, randomUUID} from 'node:crypto';
import {constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {compileReadingStyle, maxReadingStyleBytes} from '@sillyrealms/sdk/reading-style';
import {AppError, ERRORS} from '../../platform/errors.js';

function identity(name: string) {
  return name.normalize('NFC').toLowerCase();
}
function validateName(file: string) {
  const name = file.slice(0,-4);
  if (!/\.css$/i.test(file) || !name || name.trim() !== name || name.startsWith('.') || /[\p{Cc}<>:"/\\|?*]/u.test(name)
      || /^(default|con|aux|prn|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) || Buffer.byteLength(file) > 240)
    throw new AppError('INVALID_REQUEST', '无效的 CSS 文件名');
  return {id:identity(name), name:name.normalize('NFC')};
}
function validateBytes(bytes: Uint8Array) {
  if (bytes.length > maxReadingStyleBytes) throw new AppError('PAYLOAD_TOO_LARGE');
  let source: string;
  try { source = new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
  catch { throw new AppError('INVALID_REQUEST','CSS 文件必须使用 UTF-8'); }
  try { compileReadingStyle(source); }
  catch (error) { throw new AppError('INVALID_REQUEST',error instanceof Error ? error.message : '无效的 CSS'); }
  return {source, version:createHash('sha256').update(bytes).digest('hex')};
}

export class MarkdownStyles {
  private readonly styles: string;
  private readonly directory: string;
  constructor(dataRoot: string) {
    this.styles = join(dataRoot,'styles');
    this.directory = join(this.styles,'markdown');
  }
  private files() {
    for (const dir of [this.styles,this.directory]) {
      mkdirSync(dir,{recursive:true});
      if (!lstatSync(dir).isDirectory()) throw new AppError('INVALID_REQUEST','阅读样式目录无效');
    }
    return readdirSync(this.directory,{withFileTypes:true})
      .filter(entry => /\.css$/i.test(entry.name)).map(entry => entry.name).sort();
  }
  private load(file: string) {
    const item = validateName(file);
    const path = join(this.directory,file);
    if (!lstatSync(path).isFile()) throw new AppError('INVALID_REQUEST','需要普通 CSS 文件');
    const fd = openSync(path,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) throw new AppError('INVALID_REQUEST','需要普通 CSS 文件');
      if (stat.size > maxReadingStyleBytes) throw new AppError('PAYLOAD_TOO_LARGE');
      const buffer = Buffer.alloc(stat.size + 1);
      let length = 0;
      while(length < buffer.length) {
        const read = readSync(fd,buffer,length,buffer.length-length,null);
        if (!read) break;
        length += read;
      }
      if (length !== stat.size) throw new AppError('RESOURCE_CONFLICT','文件已变更，请重试');
      return {...item,...validateBytes(buffer.subarray(0,length))};
    } finally { closeSync(fd); }
  }
  list() {
    const files = this.files();
    const items: Array<{id:string;name:string;version:string}> = [];
    const invalid: Array<{file:string;reason:string}> = [];
    const names = new Set<string>(), duplicates = new Set<string>();
    for (const file of files) {
      const key = identity(file);
      if (names.has(key)) duplicates.add(key);
      names.add(key);
    }
    for (const file of files) {
      try {
        if (duplicates.has(identity(file))) throw new AppError('RESOURCE_CONFLICT','文件名重复');
        const {id,name,version} = this.load(file);
        items.push({id,name,version});
      } catch (error) { invalid.push({file,reason:error instanceof AppError ? error.detail ?? ERRORS[error.code].message : '无法读取文件'}); }
    }
    return {items,invalid};
  }
  private findFile(id: string) {
    const matches = this.files().filter(file => identity(file) === id+'.css');
    if (!matches.length) throw new AppError('NOT_FOUND');
    if (matches.length > 1) throw new AppError('RESOURCE_CONFLICT','文件名重复');
    return matches[0]!;
  }
  read(id: string) {
    return this.load(this.findFile(id));
  }
  remove(id: string) {
    if (id === 'default') throw new AppError('INVALID_REQUEST', '默认阅读样式不能删除');
    const file = this.findFile(id);
    const path = join(this.directory,file);
    if (!lstatSync(path).isFile()) throw new AppError('INVALID_REQUEST','需要普通 CSS 文件');
    unlinkSync(path);
    return {id};
  }
  import(file: string, bytes: Uint8Array) {
    return this.importWithReceipt(file, bytes).style;
  }
  importWithReceipt(file: string, bytes: Uint8Array) {
    const item = validateName(file);
    const validated = validateBytes(bytes);
    const files = this.files();
    if (files.some(name => identity(name) === item.id+'.css')) {
      const existing = this.read(item.id);
      if (existing.version !== validated.version) throw new AppError('RESOURCE_CONFLICT','阅读样式「' + existing.name + '」已存在，且内容不同');
      return {style: existing, created: false};
    }
    const temporary = join(this.directory,'.'+randomUUID()+'.tmp');
    writeFileSync(temporary,'',{flag:'wx',mode:0o600});
    try {
      writeFileSync(temporary,bytes);
      publishStyleFile(temporary,join(this.directory,item.name+'.css'));
    } finally { unlinkSync(temporary); }
    return {style: {...item,...validated}, created: true};
  }
}
