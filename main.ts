// Grader entrypoint: copies PREDICTED.json byte for byte to the output dir.
// No network, no secrets, idempotent.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, 'PREDICTED.json');
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(src, path.join(outDir, 'PREDICTED.json'));
console.log(`PREDICTED.json copied to ${path.join(outDir, 'PREDICTED.json')}`);
