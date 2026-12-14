#!/usr/bin/env node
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
  let force = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--force') {
      force = true;
    } else if (token === '--bin-dir' && argv[i + 1]) {
      binDir = path.resolve(argv[++i]);
    } else if (token === '--help' || token === '-h') {
      console.log(
        [
          'Usage: node scripts/uninstall-cli.mjs [options]',
          '',
          'Options:',
          '  --bin-dir <dir>   Target bin directory (default: ~/.local/bin)',
          '  --force           Remove even if target is not a symlink to this repo',
        ].join('\n')
      );
      process.exit(0);
    }
  }
  return { binDir, force };
}

function removeIfOwned(targetPath, force) {
  let stat = null;
  try {
    stat = fs.lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return false;
    }
    throw err;
  }

  if (stat.isDirectory() && !stat.isSymbolicLink()) {
    console.error(`Refusing to remove directory: ${targetPath}`);
    process.exit(1);
  }

  if (!force) {
    if (stat.isSymbolicLink()) {
      const target = fs.readlinkSync(targetPath);
      const resolvedTarget = path.resolve(path.dirname(targetPath), target);
      if (resolvedTarget !== cliPath) {
        console.error(
          `Refusing to remove symlink pointing elsewhere: ${targetPath} -> ${target} (use --force to override)`
        );
        process.exit(1);
      }
    } else if (process.platform === 'win32') {
      const content = fs.readFileSync(targetPath, 'utf8');
      const normalizedCli = cliPath.replace(/\\/g, '/');
      if (!content.includes(cliPath) && !content.includes(normalizedCli)) {
        console.error(
          `Refusing to remove shim not pointing to this repo: ${targetPath} (use --force to override)`
        );
        process.exit(1);
      }
    } else {
      console.error(`Refusing to remove non-symlink file: ${targetPath} (use --force to override)`);
      process.exit(1);
    }
  }

  fs.unlinkSync(targetPath);
  console.log(`Removed ${targetPath}`);
  return true;
}

function main() {
  const { binDir, force } = parseArgs(process.argv.slice(2));
  const linkPath = path.join(binDir, binName);
  const targets =
    process.platform === 'win32' ? [path.join(binDir, `${binName}.cmd`), linkPath] : [linkPath];

  let removedAny = false;
  for (const targetPath of targets) {
    if (removeIfOwned(targetPath, force)) {
      removedAny = true;
    }
  }

  if (!removedAny) {
    console.log(`${binName} is not installed at ${targets[0]}`);
    return;
  }

  console.log(`Config and session data in ~/.config/duneagent/ were preserved.`);
}

main();
