import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopDir = path.resolve(__dirname, '..');
const releaseDir = path.join(desktopDir, 'release');
const appFilesDir = path.join(releaseDir, 'app-files');

const args = process.argv.slice(2);
const isMac = args.includes('--mac') || (!args.includes('--win') && process.platform === 'darwin');
if (isMac && process.platform !== 'darwin') throw new Error('Build the macOS installer on a macOS runner.');
if (!isMac && (process.platform !== 'win32' || process.arch !== 'x64')) throw new Error('Build the Windows installer with x64 Node.js on Windows.');
const bundledConfig = JSON.parse(fs.readFileSync(path.join(desktopDir, 'codiwi.config.json'), 'utf8'));
bundledConfig.updateManifestUrl = 'https://www.codiwi.com/releases/latest.json';
if (process.env.CODIWI_RELEASE_URL) {
  const url = new URL(process.env.CODIWI_RELEASE_URL);
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('CODIWI_RELEASE_URL must be an HTTPS origin.');
  }
  bundledConfig.cloudApiUrl = url.origin;
  bundledConfig.publicRelayUrl = `wss://${url.host}/ws`;
}

console.log('----------------------------------------------------');
console.log(`⚡ Codiwi Desktop Packaging (${isMac ? `macOS ${process.arch} .app/.dmg` : 'Windows PE x64'})`);
console.log('----------------------------------------------------');

// 1. Verify build files exist
const distBin = path.join(desktopDir, 'dist', 'src', 'bin', 'desktop.js');
if (!fs.existsSync(distBin)) {
  console.error('[ERROR] Desktop build missing! Please run "pnpm desktop:build" before packaging.');
  process.exit(1);
}

// 2. Prepare release directory structure
if (fs.existsSync(releaseDir)) {
  try {
    fs.rmSync(releaseDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  } catch {
    try {
      for (const item of fs.readdirSync(releaseDir)) {
        try {
          fs.rmSync(path.join(releaseDir, item), { recursive: true, force: true });
        } catch {}
      }
    } catch {}
  }
}
fs.mkdirSync(releaseDir, { recursive: true });
fs.mkdirSync(appFilesDir, { recursive: true });

// 3. Package Application Directory Payload
console.log('\n[PACKAGING APPLICATION PAYLOAD]');
if (!isMac) {
  const nodeExePath = process.execPath;
  const nodeDestPath = path.join(appFilesDir, 'node.exe');
  fs.copyFileSync(nodeExePath, nodeDestPath);
  console.log(`✓ Bundled Node.js runtime payload: ${nodeDestPath}`);
}

// Copy dist and resources directories
copyDirSync(path.join(desktopDir, 'dist'), path.join(appFilesDir, 'dist'));
if (fs.existsSync(path.join(desktopDir, 'resources'))) {
  copyDirSync(path.join(desktopDir, 'resources'), path.join(appFilesDir, 'resources'));
}
fs.copyFileSync(path.join(desktopDir, 'package.json'), path.join(appFilesDir, 'package.json'));
fs.writeFileSync(path.join(appFilesDir, 'codiwi.config.json'), JSON.stringify(bundledConfig, null, 2) + '\n');
console.log('✓ Bundled compiled application javascript payload & manifests.');

// Copy workspace modules
const packagesDir = path.resolve(desktopDir, '../../packages');
const localDir = path.resolve(desktopDir, '../../local');

// Copy workspace dependencies directly to release app-files/node_modules/@codesync
const targetModulesDir = path.join(appFilesDir, 'node_modules', '@codesync');
fs.mkdirSync(targetModulesDir, { recursive: true });

if (fs.existsSync(packagesDir)) {
  for (const pkg of fs.readdirSync(packagesDir)) {
    const pkgPath = path.join(packagesDir, pkg);
    if (fs.statSync(pkgPath).isDirectory()) {
      copyDirSync(pkgPath, path.join(targetModulesDir, pkg));
    }
  }
}

if (fs.existsSync(localDir)) {
  // daemon
  const daemonPath = path.join(localDir, 'daemon');
  if (fs.existsSync(daemonPath)) {
    copyDirSync(daemonPath, path.join(targetModulesDir, 'daemon'));
  }
  // cli
  const cliPath = path.join(localDir, 'cli');
  if (fs.existsSync(cliPath)) {
    copyDirSync(cliPath, path.join(targetModulesDir, 'cli'));
  }
}

// Copy cloud-server
const appsDir = path.resolve(desktopDir, '..');
const cloudServerPath = path.join(appsDir, 'cloud-server');
if (fs.existsSync(cloudServerPath)) {
  copyDirSync(cloudServerPath, path.join(targetModulesDir, 'cloud-server'));
}
console.log('✓ Bundled all monorepo workspace dependencies (@codesync).');

// Copy third-party runtime dependencies recursively from pnpm virtual store
const rootTargetNm = path.join(appFilesDir, 'node_modules');
const pnpmDir = path.resolve(desktopDir, '../../node_modules/.pnpm');
if (fs.existsSync(pnpmDir)) {
  for (const storePkg of fs.readdirSync(pnpmDir)) {
    const pkgNmDir = path.join(pnpmDir, storePkg, 'node_modules');
    if (fs.existsSync(pkgNmDir)) {
      for (const item of fs.readdirSync(pkgNmDir)) {
        if (item.startsWith('.')) continue;
        const srcItem = path.join(pkgNmDir, item);
        const destItem = path.join(rootTargetNm, item);

        if (item.startsWith('@')) {
          for (const subItem of fs.readdirSync(srcItem)) {
            const subSrc = path.join(srcItem, subItem);
            const subDest = path.join(destItem, subItem);
            if (!fs.existsSync(subDest)) {
              try {
                copyDirSync(subSrc, subDest, true);
              } catch {}
            }
          }
        } else if (!fs.existsSync(destItem)) {
          try {
            copyDirSync(srcItem, destItem, true);
          } catch {}
        }
      }
    }
  }
}
console.log('✓ Bundled all third-party runtime dependencies & transitive packages.');

const pkgJson = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf-8'));

if (isMac) {
  console.log('\n[BUILDING MACOS .APP BUNDLE & .DMG]');
  const macAppDir = path.join(releaseDir, 'Codiwi.app');
  const contentsDir = path.join(macAppDir, 'Contents');
  const macOsDir = path.join(contentsDir, 'MacOS');
  const macResDir = path.join(contentsDir, 'Resources');
  const macPayloadDir = path.join(macResDir, 'app');

  fs.mkdirSync(macOsDir, { recursive: true });
  fs.mkdirSync(macResDir, { recursive: true });
  copyDirSync(appFilesDir, macPayloadDir, true);

  const macNodeDest = path.join(macOsDir, 'node');
  fs.copyFileSync(process.execPath, macNodeDest);
  fs.chmodSync(macNodeDest, 0o755);
  execFileSync(macNodeDest, ['--version']);

  const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Codiwi</string>
  <key>CFBundleDisplayName</key><string>Codiwi</string>
  <key>CFBundleIdentifier</key><string>com.codiwi.desktop</string>
  <key>CFBundleVersion</key><string>${pkgJson.version || '0.1.1'}</string>
  <key>CFBundleShortVersionString</key><string>${pkgJson.version || '0.1.1'}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>Codiwi</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key><string>com.codiwi.protocol</string>
      <key>CFBundleURLSchemes</key>
      <array><string>codiwi</string></array>
    </dict>
  </array>
</dict>
</plist>
`;
  fs.writeFileSync(path.join(contentsDir, 'Info.plist'), infoPlist, 'utf-8');

  const launcherScript = `#!/bin/bash
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
APP_ROOT="$DIR/../Resources/app"
NODE_BIN="$DIR/node"
if [ ! -x "$NODE_BIN" ]; then
  osascript -e 'display alert "Codiwi" message "Codiwi is missing a required file. Download and reinstall it from codiwi.com." as critical'
  exit 1
fi
exec "$NODE_BIN" "$APP_ROOT/dist/src/bin/desktop.js" --open "$@"
`;
  const launcherPath = path.join(macOsDir, 'Codiwi');
  fs.writeFileSync(launcherPath, launcherScript, { encoding: 'utf-8', mode: 0o755 });
  console.log(`✓ Built macOS .app bundle: ${macAppDir}`);

  const dmgName = `Codiwi-mac-${process.arch}.dmg`;
  const dmgPath = path.join(releaseDir, dmgName);
  const stagingDir = path.join(releaseDir, 'dmg-staging');
  fs.mkdirSync(stagingDir, { recursive: true });
  execFileSync('cp', ['-R', macAppDir, path.join(stagingDir, 'Codiwi.app')]);
  execFileSync('ln', ['-s', '/Applications', path.join(stagingDir, 'Applications')]);
  execFileSync('hdiutil', ['create', '-volname', 'Codiwi', '-srcfolder', stagingDir, '-ov', '-format', 'UDZO', dmgPath]);
  fs.rmSync(stagingDir, { recursive: true, force: true });
  const hashSum = crypto.createHash('sha256').update(fs.readFileSync(dmgPath)).digest('hex');
  fs.writeFileSync(path.join(releaseDir, 'SHA256SUMS.txt'), `${hashSum}  ${dmgName}\n`, 'utf-8');
  console.log(`✓ Generated macOS disk image: ${dmgPath}`);
} else {
  // Copy WebView2 assemblies to app-files and release directory
  const webview2LibDir = path.join(desktopDir, 'lib', 'webview2');
  if (fs.existsSync(webview2LibDir)) {
    for (const dll of fs.readdirSync(webview2LibDir)) {
      if (dll.endsWith('.dll')) {
        fs.copyFileSync(path.join(webview2LibDir, dll), path.join(appFilesDir, dll));
        fs.copyFileSync(path.join(webview2LibDir, dll), path.join(releaseDir, dll));
      }
    }
    console.log('✓ Bundled Microsoft WebView2 Evergreen assemblies and native loader.');
  }

  // 4. Compile Native Windows PE Executables (x64)
  console.log('\n[COMPILING NATIVE WINDOWS PE EXECUTABLES]');
  const cscCompiler = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

  const appCsSrc = path.join(desktopDir, 'scripts', 'src', 'CodeSyncApp.cs');
  const setupCsSrc = path.join(desktopDir, 'scripts', 'src', 'CodeSyncSetup.cs');
  const manifestPath = path.join(desktopDir, 'scripts', 'app.manifest');

  const installedAppExe = path.join(appFilesDir, 'Codiwi.exe');
  const rootAppExe = path.join(releaseDir, 'Codiwi.exe');
  const setupExePath = path.join(releaseDir, 'Codiwi-Setup.exe');

  const webview2WinFormsDll = path.join(webview2LibDir, 'Microsoft.Web.WebView2.WinForms.dll');
  const webview2CoreDll = path.join(webview2LibDir, 'Microsoft.Web.WebView2.Core.dll');

  const iconPath = path.join(desktopDir, 'resources', 'Codiwi.ico');
  if (fs.existsSync(iconPath)) {
    fs.copyFileSync(iconPath, path.join(releaseDir, 'Codiwi.ico'));
    fs.copyFileSync(iconPath, path.join(appFilesDir, 'Codiwi.ico'));
  }

  // Compile Codiwi.exe with WebView2 Chromium Evergreen support
  const appCompilerArgs = [
    '/target:winexe',
    '/platform:x64',
    '/r:System.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.Drawing.dll',
  ];
  if (fs.existsSync(manifestPath)) {
    appCompilerArgs.push(`/win32manifest:${manifestPath}`);
  }
  if (fs.existsSync(iconPath)) {
    appCompilerArgs.push(`/win32icon:${iconPath}`);
  }
  if (fs.existsSync(webview2WinFormsDll) && fs.existsSync(webview2CoreDll)) {
    appCompilerArgs.push(`/r:${webview2WinFormsDll}`);
    appCompilerArgs.push(`/r:${webview2CoreDll}`);
  }
  appCompilerArgs.push(`/out:${installedAppExe}`);
  appCompilerArgs.push(appCsSrc);

  execFileSync(cscCompiler, appCompilerArgs, { stdio: 'inherit' });
  fs.copyFileSync(installedAppExe, rootAppExe);
  console.log(`✓ Native Windows PE Application Executable generated: ${rootAppExe}`);

  // Compile Codiwi-Setup.exe
  const setupCompilerArgs = [
    '/target:winexe',
    '/platform:x64',
    '/r:System.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.Drawing.dll',
  ];
  if (fs.existsSync(manifestPath)) {
    setupCompilerArgs.push(`/win32manifest:${manifestPath}`);
  }
  if (fs.existsSync(iconPath)) {
    setupCompilerArgs.push(`/win32icon:${iconPath}`);
  }
  const installerPayload = path.join(releaseDir, 'installer-payload.gz');
  await pipeline(Readable.from(installerEntries(appFilesDir)), createGzip(), fs.createWriteStream(installerPayload));
  setupCompilerArgs.push(`/resource:${installerPayload},Codiwi.Payload`);
  setupCompilerArgs.push(`/resource:${path.join(desktopDir, 'package.json')},Codiwi.Metadata`);
  setupCompilerArgs.push(`/out:${setupExePath}`);
  setupCompilerArgs.push(setupCsSrc);

  try {
    execFileSync(cscCompiler, setupCompilerArgs, { stdio: 'inherit' });
  } finally {
    fs.unlinkSync(installerPayload);
  }
  console.log(`✓ Native Windows PE Installer Executable generated: ${setupExePath}`);

  // 5. Generate Checksums
  console.log('\n[CHECKSUMS GENERATION]');
  const artifacts = ['Codiwi-Setup.exe', 'Codiwi.exe'];
  const checksumLines = [];

  for (const artifact of artifacts) {
    const filePath = path.join(releaseDir, artifact);
    if (fs.existsSync(filePath)) {
      const fileBuffer = fs.readFileSync(filePath);
      const hashSum = crypto.createHash('sha256').update(fileBuffer).digest('hex');
      checksumLines.push(`${hashSum}  ${artifact}`);
      console.log(`  SHA256 (${artifact}) = ${hashSum}`);
    }
  }

  const checksumPath = path.join(releaseDir, 'SHA256SUMS.txt');
  fs.writeFileSync(checksumPath, checksumLines.join('\n') + '\n', 'utf-8');
  console.log(`✓ Checksum file created: ${checksumPath}`);
}

// Summary Report
console.log('\n----------------------------------------------------');
console.log('✓ Codiwi Desktop Release Package Ready');
console.log(`Version: ${pkgJson.version || '0.1.1'}`);
console.log(`Target Platform: ${isMac ? 'macOS (.app / .dmg)' : 'Windows x64 (PE64)'}`);
console.log(`Output Directory: ${releaseDir}`);
console.log('----------------------------------------------------');

function* installerEntries(root) {
  function* walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        yield* walk(absolute);
      } else if (entry.isFile()) {
        const name = Buffer.from(path.relative(root, absolute).split(path.sep).join('/'));
        const data = fs.readFileSync(absolute);
        const header = Buffer.alloc(8);
        header.writeUInt32LE(name.length, 0);
        header.writeUInt32LE(data.length, 4);
        yield header;
        yield name;
        yield data;
      }
    }
  }
  yield* walk(root);
  yield Buffer.alloc(4);
}

function copyDirSync(src, dest, includeNodeModules = false) {
  let realSrc;
  try {
    realSrc = fs.realpathSync(src);
  } catch {
    return;
  }
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(realSrc, { withFileTypes: true });
  for (const entry of entries) {
    if (!includeNodeModules && entry.name === 'node_modules') continue;
    if (entry.name === '.git' || entry.name === '.turbo') continue;
    const srcPath = path.join(realSrc, entry.name);
    const destPath = path.join(dest, entry.name);
    try {
      const stat = fs.statSync(srcPath);
      if (stat.isDirectory()) {
        copyDirSync(srcPath, destPath, includeNodeModules);
      } else if (stat.isFile()) {
        fs.copyFileSync(srcPath, destPath);
      }
    } catch {
      // Ignore copy issues
    }
  }
}
