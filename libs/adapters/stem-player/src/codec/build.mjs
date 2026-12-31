#!/usr/bin/env node
/**
 * Builds libs/adapters/stem-player/src/codec/decoder.wasm from pinned dr_mp3.h, dr_wav.h and decoder.c
 * using Zig (0.17.1 on PATH or set ZIG).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const zig = process.env.ZIG || 'zig';

const src = path.join(dir, 'decoder.c');
const out = path.join(dir, 'decoder.wasm');

const version = execFileSync(zig, ['version'], { encoding: 'utf8' }).trim();
if (version !== '0.17.1') throw new Error('Use Zig 0.17.1 for reproducible output.');
console.log(`Building decoder.wasm with zig ${version} (${zig})`);

const args = [
  'cc',
  '-target',
  'wasm32-wasi',
  '-mexec-model=reactor',
  '-O2',
  '-ffunction-sections',
  '-fdata-sections',
  '-fno-exceptions',
  '-Wl,--gc-sections',
  '-Wl,--strip-debug',
  '-Wl,--export-dynamic',
  '-Wl,-z,stack-size=262144',
  '-Wl,--initial-memory=2097152',
  '-Wl,--max-memory=16777216',
  '-o',
  out,
  src,
];

execFileSync(zig, args, { stdio: 'inherit', cwd: dir });

const bytes = fs.readFileSync(out);
const hash = createHash('sha256').update(bytes).digest('hex');
console.log(`Wrote ${out} (${bytes.length} bytes, sha256=${hash})`);
