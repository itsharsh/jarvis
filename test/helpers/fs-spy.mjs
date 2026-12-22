// Loaded into a server under test with --import: reports every file it reads or writes through node:fs.
import fs from 'node:fs';
import promises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';

const NAMES = [
  'access',
  'appendFile',
  'chmod',
  'createReadStream',
  'createWriteStream',
  'existsSync',
  'lstat',
  'mkdir',
  'mkdtemp',
  'open',
  'opendir',
  'readFile',
  'readdir',
  'readlink',
  'realpath',
  'rename',
  'rm',
  'stat',
  'unlink',
  'writeFile',
];

const report = process.stderr.write.bind(process.stderr);
for (const api of [fs, promises])
  for (const name of NAMES.flatMap((n) => [n, `${n}Sync`])) {
    const real = api[name];
    if (typeof real !== 'function') continue;
    api[name] = function (file, ...rest) {
      const at = file instanceof URL ? fileURLToPath(file) : file;
      if (typeof at === 'string') report(`fs ${name} ${at}\n`);
      return real.call(this, file, ...rest);
    };
  }
syncBuiltinESMExports();
