import {buildSpeech} from './build-speech.mjs';
import { build, Platform, Arch } from 'electron-builder';
import {access, readFile} from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const projectDir = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(await readFile(join(projectDir, 'package.json'), 'utf8'));
const platform = process.argv[2] ?? process.platform;
const arch = process.argv[3] ?? process.arch;
if (!(platform === 'darwin' && ['arm64', 'x64'].includes(arch) || platform === 'win32' && arch === 'x64')) {
  throw Error('Supported targets: darwin arm64, darwin x64, win32 x64');
}
const entitlements = join(projectDir,'speech/entitlements.mac.plist');
const signed = process.env.SR_RELEASE_SIGNED === 'true';
if (signed && platform === 'darwin' && !(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID)) {
  throw Error('macOS distribution requires Apple notarization credentials');
}
if (signed && process.env.GITHUB_REF_NAME && process.env.GITHUB_REF_NAME !== 'v' + pkg.version) {
  throw Error('Release tag must match apps/desktop/package.json version');
}
const helpers = join(projectDir,'dist/content/speech');
if (platform === 'darwin' && process.platform === 'darwin' && arch !== process.arch)
  await buildSpeech(projectDir, helpers, arch);
await access(join(helpers, platform === 'win32' ? 'dictate.exe' : 'dictate'));
const target = platform === 'darwin' ? Platform.MAC : Platform.WINDOWS;
await build({ projectDir:join(projectDir,'dist/app'), targets: target.createTarget(platform === 'darwin' ? 'dmg' : 'nsis', Arch[arch]),
  publish: 'never', config: {
    appId: 'com.sillyrealms.next.desktop', productName: 'SillyRealms', electronVersion: pkg.dependencies.electron,
    directories: { app: '.', output:join(projectDir,'dist/packages') }, npmRebuild: false,
    files: ['package.json', 'LICENSE', 'main.cjs', 'speech-preload.cjs','!node_modules/**/*'], extraResources: [{ from:join(projectDir,'dist/content'), to: 'sr' }],
    artifactName: 'SillyRealms-${version}-${os}-${arch}.${ext}',
    mac: { entitlements, entitlementsInherit:entitlements,
      extendInfo: {NSMicrophoneUsageDescription:'将说话内容写入舞台输入框。',
      NSSpeechRecognitionUsageDescription:'使用系统语音识别将说话内容转为草稿。部分语言由 Apple 在线识别。'},
      binaries:['Contents/Resources/sr/speech/dictate'], category: 'public.app-category.entertainment', notarize: signed,
      ...(signed ? {} : { identity: '-', hardenedRuntime: false }) },
    nsis: { oneClick: false, perMachine: false, deleteAppDataOnUninstall: false },
    forceCodeSigning: signed,
  },
});
