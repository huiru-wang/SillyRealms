import {execFileSync} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

export async function buildSpeech(desktop, output, arch = process.arch) {
  const source = join(desktop,'speech');
  await mkdir(output,{recursive:true});
  if (process.platform === 'darwin') {
    execFileSync('xcrun',['swiftc','-O','-target',(arch === 'x64' ? 'x86_64' : 'arm64') + '-apple-macos12.0','-module-cache-path',join(tmpdir(),'sr-speech-swift-cache'),
      join(source,'Dictate.swift'),'-Xlinker','-sectcreate','-Xlinker','__TEXT','-Xlinker','__info_plist',
      '-Xlinker',join(source,'Info.plist'),'-o',join(output,'dictate')],{stdio:'inherit'});
  } else if (process.platform === 'win32') {
    const framework = join(process.env['ProgramFiles(x86)'],'Reference Assemblies','Microsoft','Framework','.NETFramework','v4.8');
    const csc = join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
    execFileSync(csc,['/nologo','/optimize+','/platform:x64','/out:'+join(output,'dictate.exe'),
      '/reference:'+join(framework,'System.Speech.dll'),'/reference:'+join(framework,'System.Web.Extensions.dll'),
      join(source,'Dictate.cs')],{stdio:'inherit'});
  }
}
