import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

/*
 * Makes the installer of the Windows program: dist/windows/Retail-POS-Setup-<version>.exe. Works on Windows, and on Linux
 * with Wine. `--folder` stops before the installer. `--here` builds for this computer instead, to try the program on it.
 */
const here = process.argv.includes('--here'); const folder = here || process.argv.includes('--folder'); const root = path.resolve(import.meta.dirname, '..'); const out = path.join(root, here ? 'dist/here' : 'dist/windows'); const app = path.join(out, 'app'); const desktop = path.join(root, 'desktop');
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32', ...o }); const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!fs.existsSync(path.join(root, 'dist/web/index.html')) || !process.argv.includes('--no-build')) run('npm', ['run', 'build'], { cwd: root });
if (!fs.existsSync(path.join(desktop, 'node_modules/electron-builder'))) run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: desktop });

// The packages the server needs at run time, at the versions of the lock file, for the computer it will run on.
fs.rmSync(app, { recursive: true, force: true }); fs.mkdirSync(app, { recursive: true }); const stage = path.join(out, 'packages'); fs.rmSync(stage, { recursive: true, force: true });
for (const f of ['package.json', 'package-lock.json', 'apps/api/package.json', 'apps/web/package.json', 'packages/contracts/package.json', 'packages/domain/package.json', 'packages/storage-json/package.json']) { fs.mkdirSync(path.dirname(path.join(stage, f)), { recursive: true }); fs.copyFileSync(path.join(root, f), path.join(stage, f)); }
run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '-w', 'apps/api', ...(here ? [] : ['--os=win32', '--cpu=x64'])], { cwd: stage }); fs.rmSync(path.join(stage, 'node_modules/@pos'), { recursive: true, force: true });
fs.renameSync(path.join(stage, 'node_modules'), path.join(app, 'node_modules')); fs.rmSync(stage, { recursive: true, force: true });
for (const d of ['api', 'web']) fs.cpSync(path.join(root, 'dist', d), path.join(app, 'dist', d), { recursive: true, filter: (f) => !f.endsWith('.map') });
fs.copyFileSync(path.join(desktop, 'main.cjs'), path.join(app, 'main.cjs')); fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'retail-pos', productName: 'Retail POS', version, description: 'Retail POS', author: 'Retail POS', main: 'main.cjs' }, null, 1));
await sharp(path.join(root, 'apps/web/public/icon.svg'), { density: 1200 }).resize(512, 512).png().toFile(path.join(app, 'icon.png'));

const config = {
  appId: 'app.retailpos.windows', productName: 'Retail POS', electronVersion: JSON.parse(fs.readFileSync(path.join(desktop, 'node_modules/electron/package.json'), 'utf8')).version, npmRebuild: false, publish: null,
  directories: { app, output: out, buildResources: desktop }, icon: path.join(app, 'icon.png'),
  files: ['main.cjs', 'icon.png', 'package.json', 'dist/**/*', { from: path.join(app, 'node_modules'), to: 'node_modules', filter: ['**/*', '!**/*.{md,markdown,map,ts,mts,cts}', '!**/{test,tests,__tests__,docs,example,examples,benchmark,benchmarks}/**'] }],
  asar: true, asarUnpack: ['**/*.node', '**/@img/**', '**/@node-rs/**'], electronLanguages: ['en-US'],
  win: { target: [{ target: 'nsis', arch: ['x64'] }], artifactName: 'Retail-POS-Setup-${version}.${ext}' }, linux: { target: 'dir' },
  // For one person, without asking for an administrator. Removing the program leaves the records where they are.
  nsis: { oneClick: true, perMachine: false, createDesktopShortcut: 'always', createStartMenuShortcut: true, shortcutName: 'Retail POS', deleteAppDataOnUninstall: false, runAfterFinish: true },
};
const file = path.join(out, 'builder.json'); fs.writeFileSync(file, JSON.stringify(config, null, 1));
run(process.execPath, [path.join(desktop, 'node_modules/electron-builder/cli.js'), here ? '--linux' : '--win', '--x64', '--config', file, '--projectDir', desktop, '--publish', 'never', ...(folder ? ['--dir'] : [])], { cwd: desktop, shell: false }); fs.rmSync(file);
if (!folder) { const exe = path.join(out, `Retail-POS-Setup-${version}.exe`); console.log(`${exe}  ${(fs.statSync(exe).size / 1048576).toFixed(1)} MB`); }
