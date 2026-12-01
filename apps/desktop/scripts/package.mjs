import { build, Platform, Arch } from 'electron-builder';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const projectDir = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(await readFile(join(projectDir, 'package.json'), 'utf8'));
const platform = process.argv[2] ?? process.platform;
const arch = process.argv[3] ?? process.arch;
if (!(platform === 'darwin' && ['arm64', 'x64'].includes(arch) || platform === 'win32' && arch === 'x64')) {
  throw Error('Supported targets: darwin arm64, darwin x64, win32 x64');
}
const signed = process.env.SR_RELEASE_SIGNED === 'true';
if (signed && platform === 'darwin' && !(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID)) {
  throw Error('macOS distribution requires Apple notarization credentials');
}
if (signed && process.env.GITHUB_REF_NAME && process.env.GITHUB_REF_NAME !== 'v' + pkg.version) {
  throw Error('Release tag must match apps/desktop/package.json version');
}
const target = platform === 'darwin' ? Platform.MAC : Platform.WINDOWS;
await build({ projectDir, targets: target.createTarget(platform === 'darwin' ? 'dmg' : 'nsis', Arch[arch]),
  publish: 'never', config: {
    appId: 'com.sillyrealms.desktop', productName: 'SillyRealms', electronVersion: pkg.devDependencies.electron,
    directories: { app: 'build/app', output: 'dist' }, npmRebuild: false,
    files: ['package.json', 'main.cjs'], extraResources: [{ from: 'build/content', to: 'sr' }],
    artifactName: 'SillyRealms-${version}-${os}-${arch}.${ext}',
    mac: { category: 'public.app-category.entertainment', notarize: signed,
      ...(signed ? {} : { identity: '-', hardenedRuntime: false }) },
    nsis: { oneClick: false, perMachine: false, deleteAppDataOnUninstall: false },
    forceCodeSigning: signed,
  },
});
