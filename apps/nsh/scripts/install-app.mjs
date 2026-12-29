#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(appRoot, '..', '..');
const configPath = path.join(appRoot, 'nsh.json');
const outDir = path.join(appRoot, '.nsh', 'out');

function readAppMeta() {
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  return {
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Dune',
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : 'com.duneagent.app',
  };
}

function parseArgs(argv) {
  let targetDir = '/Applications';
  let skipBuild = false;
  let signIdentity = '-';
  let runAfterInstall = false;
  let offline = true;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--skip-build') {
      skipBuild = true;
    } else if (token === '--run') {
      runAfterInstall = true;
    } else if (token === '--rebuild-runner') {
      offline = false;
    } else if (token === '--target' && argv[i + 1]) {
      targetDir = path.resolve(argv[++i]);
    } else if (token === '--sign' && argv[i + 1]) {
      signIdentity = argv[++i];
    } else if (token === '--help' || token === '-h') {
      console.log(
        [
          'Usage: node apps/nsh/scripts/install-app.mjs [options]',
          '',
          'Options:',
          '  --target <dir>     Install directory for Dune.app on macOS (default: /Applications)',
          '  --sign <identity>  macOS codesign identity (default: - for ad-hoc)',
          '  --skip-build       Skip running pnpm run build:nsh before packaging',
          '  --rebuild-runner   Allow nsh/cargo to fetch crates and build a custom stripped runner',
          '  --run              Open the installed app after installation',
        ].join('\n')
      );
      process.exit(0);
    }
  }
  return { targetDir, skipBuild, signIdentity, runAfterInstall, offline };
}

function runOrExit(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...opts,
  });
  if (result.error) {
    console.error(`Failed to run ${cmd}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function main() {
  if (process.platform !== 'darwin') {
    console.error(`Unsupported platform for install-app.mjs: ${process.platform}. Currently only macOS (/Applications/*.app) is automated.`);
    process.exit(1);
  }

  const { name } = readAppMeta();
  const { targetDir, skipBuild, signIdentity, runAfterInstall, offline } = parseArgs(process.argv.slice(2));

  if (!skipBuild) {
    console.log('Building @vscode-chat/nsh...');
    runOrExit('pnpm', ['run', 'build:nsh']);
  }

  console.log(`Packaging ${name}.app with nsh...`);
  const packageArgs = ['package', '--target', 'macos', '--sign', signIdentity, '-o', outDir];
  if (offline) {
    packageArgs.push('--offline');
  }
  runOrExit('nsh', packageArgs, {
    cwd: appRoot,
  });

  const builtApp = path.join(outDir, `${name}.app`);
  if (!fs.existsSync(builtApp)) {
    console.error(`Packaged app bundle not found: ${builtApp}`);
    process.exit(1);
  }

  fs.mkdirSync(targetDir, { recursive: true });
  const installedApp = path.join(targetDir, `${name}.app`);
  if (fs.existsSync(installedApp)) {
    fs.rmSync(installedApp, { recursive: true, force: true });
  }

  runOrExit('ditto', [builtApp, installedApp]);

  console.log(`Installed ${name}.app to:`);
  console.log(`  ${installedApp}`);

  if (runAfterInstall) {
    runOrExit('open', [installedApp]);
  }
}

main();
