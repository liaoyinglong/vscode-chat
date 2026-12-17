import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, '..');
const srcPath = path.join(appDir, 'native', 'read-drag-pasteboard.swift');
const outDir = path.join(appDir, 'dist', 'native');
const outPath = path.join(outDir, 'read-drag-pasteboard');

if (process.platform !== 'darwin') {
  process.exit(0);
}

if (!fs.existsSync(srcPath)) {
  process.exit(0);
}

try {
  const srcStat = fs.statSync(srcPath);
  const outStat = fs.existsSync(outPath) ? fs.statSync(outPath) : null;
  if (outStat && outStat.mtimeMs >= srcStat.mtimeMs) {
    process.exit(0);
  }
} catch {
  // Proceed with compilation.
}

fs.mkdirSync(outDir, { recursive: true });

try {
  execFileSync('swiftc', ['-O', srcPath, '-o', outPath], {
    stdio: 'inherit',
  });
} catch (error) {
  process.stderr.write(
    `[build-native] Warning: failed to compile ${path.basename(srcPath)}: ${
      error instanceof Error ? error.message : String(error)
    }\n`
  );
}
