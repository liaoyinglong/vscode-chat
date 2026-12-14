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

function main() {
  const { binDir, force } = parseArgs(process.argv.slice(2));
  const linkPath = path.join(binDir, binName);

  let stat = null;
  try {
    stat = fs.lstatSync(linkPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      console.log(`${binName} is not installed at ${linkPath}`);
      return;
    }
    throw err;
  }

  if (stat.isDirectory() && !stat.isSymbolicLink()) {
    console.error(`Refusing to remove directory: ${linkPath}`);
    process.exit(1);
  }

  if (!force) {
    if (!stat.isSymbolicLink()) {
      console.error(`Refusing to remove non-symlink file: ${linkPath} (use --force to override)`);
      process.exit(1);
    }
    const target = fs.readlinkSync(linkPath);
    const resolvedTarget = path.resolve(path.dirname(linkPath), target);
    if (resolvedTarget !== cliPath) {
      console.error(
        `Refusing to remove symlink pointing elsewhere: ${linkPath} -> ${target} (use --force to override)`
      );
      process.exit(1);
    }
  }

  fs.unlinkSync(linkPath);
  console.log(`Removed ${linkPath}`);
  console.log(`Config and session data in ~/.config/duneagent/ were preserved.`);
}

main();
