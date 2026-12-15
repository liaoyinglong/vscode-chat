#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const cliPath = path.join(repoRoot, 'packages', 'daemon', 'dist', 'cli.js');
const binName = 'duneagent';

function parseArgs(argv) {
  let binDir = path.join(os.homedir(), '.local', 'bin');
  let skipBuild = false;
  let restart = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--skip-build') {
      skipBuild = true;
    } else if (token === '--restart') {
      restart = true;
    } else if (token === '--bin-dir' && argv[i + 1]) {
      binDir = path.resolve(argv[++i]);
    } else if (token === '--help' || token === '-h') {
      console.log(
        [
          'Usage: node scripts/install-cli.mjs [options]',
          '',
          'Options:',
          '  --bin-dir <dir>   Target bin directory (default: ~/.local/bin)',
          '  --skip-build      Skip building shared and daemon packages',
          '  --restart         Restart the daemon if it is currently running',
        ].join('\n')
      );
      process.exit(0);
    }
  }
  return { binDir, skipBuild, restart };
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
  const { binDir, skipBuild, restart } = parseArgs(process.argv.slice(2));
  const linkPath = path.join(binDir, binName);

  if (!skipBuild) {
    console.log('Building @vscode-chat/shared, @vscode-chat/daemon, and @vscode-chat/webui...');
    runOrExit('pnpm', ['run', 'build:shared']);
    runOrExit('pnpm', ['run', 'build:daemon']);
    runOrExit('pnpm', ['run', 'build:webui']);
  }

  if (!fs.existsSync(cliPath)) {
    console.error(`Built CLI entry not found: ${cliPath}`);
    process.exit(1);
  }

  if (process.platform !== 'win32') {
    fs.chmodSync(cliPath, 0o755);
  }
  fs.mkdirSync(binDir, { recursive: true });

  if (process.platform === 'win32') {
    const cmdPath = path.join(binDir, `${binName}.cmd`);
    const shPath = linkPath;
    const cmdContent = `@echo off\r\n"${process.execPath}" "${cliPath}" %*\r\n`;
    const shContent = `#!/bin/sh\nexec "${process.execPath.replace(/\\/g, '/')}" "${cliPath.replace(/\\/g, '/')}" "$@"\n`;
    fs.writeFileSync(cmdPath, cmdContent, 'utf8');
    fs.writeFileSync(shPath, shContent, 'utf8');
  } else {
    let existingStat = null;
    try {
      existingStat = fs.lstatSync(linkPath);
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        throw err;
      }
    }

    if (existingStat) {
      if (existingStat.isDirectory() && !existingStat.isSymbolicLink()) {
        console.error(`Refusing to overwrite directory: ${linkPath}`);
        process.exit(1);
      }
      fs.unlinkSync(linkPath);
    }

    fs.symlinkSync(cliPath, linkPath);
  }

  const versionResult = spawnSync(process.execPath, [cliPath, '--version'], {
    encoding: 'utf8',
  });
  const version = versionResult.status === 0 ? versionResult.stdout.trim() : 'unknown';

  console.log(`Installed ${binName} ${version}`);
  if (process.platform === 'win32') {
    console.log(`  ${path.join(binDir, `${binName}.cmd`)} -> ${cliPath}`);
  } else {
    console.log(`  ${linkPath} -> ${cliPath}`);
  }

  if (restart) {
    const restartResult = spawnSync(process.execPath, [cliPath, 'daemon', 'restart', '--if-running'], {
      encoding: 'utf8',
    });
    if (restartResult.stdout?.trim()) {
      console.log(`  ${restartResult.stdout.trim()}`);
    }
    if (restartResult.status !== 0 && restartResult.stderr?.trim()) {
      console.error(`  ${restartResult.stderr.trim()}`);
    }
  }

  const statusResult = spawnSync(process.execPath, [cliPath, 'daemon', 'status'], {
    encoding: 'utf8',
  });
  if (statusResult.stdout?.trim()) {
    console.log(`  ${statusResult.stdout.trim()}`);
  }
  if (!restart && statusResult.status === 0) {
    console.log('  Note: Daemon is running. Run "duneagent daemon restart" when ready to apply changes.');
  }

  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const resolvedBinDir = path.resolve(binDir);
  const isWin = process.platform === 'win32';
  const inPath = pathDirs.some((dir) => {
    const resolved = path.resolve(dir);
    return isWin
      ? resolved.toLowerCase() === resolvedBinDir.toLowerCase()
      : resolved === resolvedBinDir;
  });
  if (!inPath) {
    console.warn('');
    console.warn(`Warning: ${binDir} is not in your PATH.`);
    if (isWin) {
      console.warn(`Add it to your User PATH in PowerShell:`);
      console.warn(`  [Environment]::SetEnvironmentVariable("Path", "$env:Path;${binDir}", "User")`);
    } else {
      console.warn(`Add this to your shell profile:`);
      console.warn(`  export PATH="${binDir}:$PATH"`);
    }
  }
}

main();
