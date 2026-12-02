import { rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Cross-platform build: replaces "rm -rf dist && NODE_ENV=production rspack build ..."
// which only works in POSIX shells.
const root = dirname(dirname(fileURLToPath(import.meta.url)));
rmSync(join(root, 'dist'), { recursive: true, force: true });

const rspackBin = join(root, 'node_modules', '@rspack', 'cli', 'bin', 'rspack.js');
const result = spawnSync(
  process.execPath,
  [rspackBin, 'build', '-c', 'rspack.config.ts'],
  { cwd: root, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production' } },
);

process.exit(result.status ?? 1);
