#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(pluginRoot, '..', '..');
const pluginId = 'liaoyinglong.duneagent-chat';

function defaultTargetDir() {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Winc', 'plugins', pluginId);
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Winc', 'plugins', pluginId);
  }
  const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(dataHome, 'Winc', 'plugins', pluginId);
}

function parseArgs(argv) {
  let targetDir = defaultTargetDir();
  let skipBuild = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--skip-build') {
      skipBuild = true;
    } else if (token === '--target' && argv[i + 1]) {
      targetDir = path.resolve(argv[++i]);
    } else if (token === '--help' || token === '-h') {
      console.log(
        [
          'Usage: node apps/winc/scripts/install-plugin.mjs [options]',
          '',
          'Options:',
          '  --target <dir>   Target Winc plugin directory',
          '  --skip-build     Skip building @vscode-chat/winc',
        ].join('\n')
      );
      process.exit(0);
    }
  }
  return { targetDir, skipBuild };
}

function main() {
  const { targetDir, skipBuild } = parseArgs(process.argv.slice(2));
  if (!skipBuild) {
    console.log('Building @vscode-chat/winc...');
    const result = spawnSync('pnpm', ['run', 'build:winc'], {
      cwd: repoRoot,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (result.error) {
      console.error(`Failed to run pnpm: ${result.error.message}`);
      process.exit(1);
    }
    if (result.status !== 0) {
      process.exit(result.status ?? 1);
    }
  }

  const distEntry = path.join(pluginRoot, 'dist', 'main.mjs');
  if (!fs.existsSync(distEntry)) {
    console.error(`Built Winc plugin entry not found: ${distEntry}`);
    process.exit(1);
  }

  fs.mkdirSync(path.join(targetDir, 'dist'), { recursive: true });
  fs.copyFileSync(path.join(pluginRoot, 'plugin.json'), path.join(targetDir, 'plugin.json'));
  fs.copyFileSync(path.join(pluginRoot, 'README.md'), path.join(targetDir, 'README.md'));
  fs.copyFileSync(distEntry, path.join(targetDir, 'dist', 'main.mjs'));

  const sourceMap = `${distEntry}.map`;
  if (fs.existsSync(sourceMap)) {
    fs.copyFileSync(sourceMap, path.join(targetDir, 'dist', 'main.mjs.map'));
  }

  for (const legacyFile of ['main.mjs', 'attachments.mjs', 'format.mjs']) {
    const legacyPath = path.join(targetDir, legacyFile);
    if (fs.existsSync(legacyPath)) {
      fs.unlinkSync(legacyPath);
    }
  }

  console.log(`Installed ${pluginId} to:`);
  console.log(`  ${targetDir}`);
  console.log('Reload or re-enable the Dune Chat plugin in Winc if it is currently running.');
}

main();
