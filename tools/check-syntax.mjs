import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = [];

function walk(directory) {
  for (const entry of readdirSync(directory)) {
    if (entry === 'node_modules' || entry === '.git') continue;
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) {
      walk(full);
    } else if (/\.(?:js|mjs)$/.test(entry)) {
      files.push(full);
    }
  }
}

walk(root);
let passed = 0;
const failures = [];
for (const file of files.sort()) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status === 0) {
    passed += 1;
  } else {
    failures.push({ file, output: String(result.stderr || result.stdout || '').trim() });
  }
}

for (const failure of failures) {
  console.error('SYNTAX_FAIL ' + relative(root, failure.file));
  console.error(failure.output);
}
console.log('SYNTAX_CHECKED ' + files.length);
console.log('SYNTAX_PASSED ' + passed);
if (failures.length) process.exitCode = 1;
