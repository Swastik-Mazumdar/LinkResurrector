#!/usr/bin/env node

/**
 * Universal zero-config installer for LinkResurrector (macOS, Windows, Linux).
 *
 * Installs and auto-starts BOTH:
 *   1. Chrome/Brave/Edge Native Messaging host (`com.linkresurrector.native`)
 *   2. Auto-starting local background recovery daemon (`127.0.0.1:8787`)
 *
 * Uses LinkResurrector's pinned Extension ID automatically so the user NEVER
 * has to copy-paste an Extension ID in the terminal.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PINNED_EXTENSION_ID = 'delpoelopfijifinemddekmakbkaijgb';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function resolveExtId(arg) {
  const candidate = (arg || process.env.LINKRESURRECTOR_EXTENSION_ID || DEFAULT_PINNED_EXTENSION_ID).trim();
  if (!/^[a-p]{32}$/.test(candidate)) {
    throw new Error(`Invalid Chrome extension ID "${candidate}". Expected 32 lowercase characters a-p.`);
  }
  return candidate;
}

function xmlEscape(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function installHelperAndDaemon(options = {}) {
  const extId = resolveExtId(options.extId);
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor < 18) {
    throw new Error(`Node.js 18 or newer is required (found v${process.versions.node}).`);
  }

  const home = options.homeDir || os.homedir();
  const platform = options.platform || process.platform;
  const isWin = platform === 'win32';
  const isMac = platform === 'darwin';
  const skipLaunch = Boolean(options.skipLaunch || process.env.LR_SKIP_LAUNCH === '1');

  let installRoot = options.installRoot || process.env.LR_INSTALL_ROOT;
  if (!installRoot) {
    if (isWin) {
      installRoot = path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'LinkResurrector', 'native');
    } else if (isMac) {
      installRoot = path.join(home, 'Library', 'Application Support', 'LinkResurrector', 'native');
    } else {
      installRoot = path.join(home, '.local', 'share', 'linkresurrector', 'native');
    }
  }

  // Clean and create install directory
  if (fs.existsSync(installRoot)) {
    fs.rmSync(installRoot, { recursive: true, force: true });
  }
  fs.mkdirSync(installRoot, { recursive: true });

  // Copy engine runtime files
  const sourceSrc = path.join(moduleDir, 'src');
  const destSrc = path.join(installRoot, 'src');
  if (fs.existsSync(sourceSrc)) {
    fs.cpSync(sourceSrc, destSrc, { recursive: true });
  }
  fs.copyFileSync(path.join(moduleDir, 'native-host.js'), path.join(installRoot, 'native-host.js'));
  if (fs.existsSync(path.join(moduleDir, 'index.js'))) {
    fs.copyFileSync(path.join(moduleDir, 'index.js'), path.join(installRoot, 'index.js'));
  }

  const envExample = path.join(moduleDir, '.env.example');
  if (fs.existsSync(envExample)) {
    fs.copyFileSync(envExample, path.join(path.dirname(installRoot), '.env.example'));
  }

  fs.writeFileSync(path.join(installRoot, 'package.json'), '{"type":"module"}\n');

  // Create Native Messaging launcher wrapper
  const scriptPath = path.join(installRoot, 'native-host.js');
  const daemonScriptPath = path.join(installRoot, 'index.js');
  let launcherPath;

  if (isWin) {
    launcherPath = path.join(installRoot, 'linkresurrector-host.bat');
    fs.writeFileSync(launcherPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, 'ascii');
  } else {
    launcherPath = path.join(installRoot, 'linkresurrector-host.sh');
    fs.writeFileSync(
      launcherPath,
      `#!/usr/bin/env bash\nexec "${process.execPath}" "${scriptPath}" "$@"\n`,
      { encoding: 'utf8', mode: 0o755 }
    );
  }

  // Native Messaging Manifest (allows pinned extension ID)
  const manifest = {
    name: 'com.linkresurrector.native',
    description: 'LinkResurrector on-device URL recovery helper',
    path: launcherPath,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${extId}/`],
  };

  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
  const localManifestPath = path.join(installRoot, 'com.linkresurrector.native.json');
  fs.writeFileSync(localManifestPath, manifestJson);

  const registeredBrowsers = [];
  if (isWin && !skipLaunch) {
    const registryTargets = [
      'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.linkresurrector.native',
      'HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\com.linkresurrector.native',
      'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.linkresurrector.native',
    ];
    for (const regKey of registryTargets) {
      try {
        execFileSync('reg', ['add', regKey, '/ve', '/t', 'REG_SZ', '/d', localManifestPath, '/f'], { stdio: 'ignore' });
        registeredBrowsers.push(regKey);
      } catch {
        // Browser not installed or reg unavailable
      }
    }
  } else if (!isWin) {
    const browserDirs = isMac
      ? [
          path.join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts'),
          path.join(home, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts'),
          path.join(home, 'Library', 'Application Support', 'Chromium', 'NativeMessagingHosts'),
          path.join(home, 'Library', 'Application Support', 'Microsoft Edge', 'NativeMessagingHosts'),
        ]
      : [
          path.join(home, '.config', 'google-chrome', 'NativeMessagingHosts'),
          path.join(home, '.config', 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts'),
          path.join(home, '.config', 'chromium', 'NativeMessagingHosts'),
          path.join(home, '.config', 'microsoft-edge', 'NativeMessagingHosts'),
        ];

    for (const dir of browserDirs) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'com.linkresurrector.native.json'), manifestJson);
        registeredBrowsers.push(dir);
      } catch {
        // Ignore directories that cannot be written
      }
    }
  }

  // Install auto-starting OS background daemon (127.0.0.1:8787)
  let daemonServiceFile = null;
  let daemonStarted = false;

  if (isMac) {
    const launchAgentsDir = path.join(home, 'Library', 'LaunchAgents');
    fs.mkdirSync(launchAgentsDir, { recursive: true });
    daemonServiceFile = path.join(launchAgentsDir, 'com.linkresurrector.daemon.plist');
    const logPath = path.join(installRoot, 'daemon.log');
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.linkresurrector.daemon</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEscape(process.execPath)}</string>
    <string>${xmlEscape(daemonScriptPath)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>LR_ALLOWED_ORIGINS</key>
    <string>${xmlEscape(`chrome-extension://${extId}`)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xmlEscape(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(logPath)}</string>
</dict>
</plist>
`;
    fs.writeFileSync(daemonServiceFile, plist, { mode: 0o644 });

    if (!skipLaunch) {
      try {
        const uid = typeof process.getuid === 'function' ? process.getuid() : '';
        try {
          execFileSync('launchctl', ['bootout', `gui/${uid}`, daemonServiceFile], { stdio: 'ignore' });
        } catch {}
        try {
          execFileSync('launchctl', ['bootstrap', `gui/${uid}`, daemonServiceFile], { stdio: 'ignore' });
          daemonStarted = true;
        } catch {
          try { execFileSync('launchctl', ['unload', daemonServiceFile], { stdio: 'ignore' }); } catch {}
          execFileSync('launchctl', ['load', '-w', daemonServiceFile], { stdio: 'ignore' });
          daemonStarted = true;
        }
      } catch {
        // Fallback detached start if launchctl unavailable in current session
        try {
          const child = spawn(process.execPath, [daemonScriptPath], {
            detached: true,
            stdio: 'ignore',
            env: { ...process.env, LR_ALLOWED_ORIGINS: `chrome-extension://${extId}` },
          });
          child.unref();
          daemonStarted = true;
        } catch {}
      }
    }
  } else if (isWin) {
    const startupDir = path.join(home, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    fs.mkdirSync(startupDir, { recursive: true });
    const daemonBat = path.join(installRoot, 'linkresurrector-daemon.bat');
    fs.writeFileSync(
      daemonBat,
      `@echo off\r\nset LR_ALLOWED_ORIGINS=chrome-extension://${extId}\r\n"${process.execPath}" "${daemonScriptPath}"\r\n`,
      'ascii'
    );
    daemonServiceFile = path.join(startupDir, 'LinkResurrector-Daemon.vbs');
    const vbsContent = `Set WshShell = CreateObject("WScript.Shell")\r\nWshShell.Run """${daemonBat}""", 0, False\r\n`;
    fs.writeFileSync(daemonServiceFile, vbsContent, 'ascii');

    if (!skipLaunch) {
      try {
        const child = spawn(process.execPath, [daemonScriptPath], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          env: { ...process.env, LR_ALLOWED_ORIGINS: `chrome-extension://${extId}` },
        });
        child.unref();
        daemonStarted = true;
      } catch {}
    }
  } else {
    const systemdDir = path.join(home, '.config', 'systemd', 'user');
    fs.mkdirSync(systemdDir, { recursive: true });
    daemonServiceFile = path.join(systemdDir, 'linkresurrector.service');
    const unit = `[Unit]
Description=LinkResurrector Local Recovery Daemon
After=network.target

[Service]
ExecStart="${process.execPath}" "${daemonScriptPath}"
Environment=LR_ALLOWED_ORIGINS=chrome-extension://${extId}
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
`;
    fs.writeFileSync(daemonServiceFile, unit, { mode: 0o644 });

    if (!skipLaunch) {
      try {
        execFileSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
        execFileSync('systemctl', ['--user', 'enable', '--now', 'linkresurrector.service'], { stdio: 'ignore' });
        daemonStarted = true;
      } catch {
        try {
          const child = spawn(process.execPath, [daemonScriptPath], {
            detached: true,
            stdio: 'ignore',
            env: { ...process.env, LR_ALLOWED_ORIGINS: `chrome-extension://${extId}` },
          });
          child.unref();
          daemonStarted = true;
        } catch {}
      }
    }
  }

  return {
    extId,
    installRoot,
    launcherPath,
    daemonScriptPath,
    daemonServiceFile,
    daemonStarted,
    registeredBrowsers,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = installHelperAndDaemon({ extId: process.argv[2] });
    console.log('\x1b[32m[✓] LinkResurrector Native Helper & Auto-Start Daemon installed!\x1b[0m');
    console.log(`    Extension ID (pinned): ${result.extId}`);
    console.log(`    Native Host:           ${result.launcherPath}`);
    console.log(`    Daemon Service:        ${result.daemonServiceFile}`);
    console.log(`    Daemon Auto-Started:   ${result.daemonStarted ? 'Yes (running on 127.0.0.1:8787)' : 'Skipped'}`);
    console.log('\nYou can now load LinkResurrector in Chrome/Brave immediately — zero manual Extension ID setup needed!\n');
  } catch (err) {
    console.error(`\x1b[31m[Error] ${err.message}\x1b[0m`);
    process.exit(1);
  }
}
