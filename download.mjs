// Fetches one pinned file into the private data folder. Shared by the voice:* scripts.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const STALE_MS = 10 * 60_000; // a download writes all the time, so a part this old was abandoned

async function sha256Of(file) {
  const sum = createHash('sha256');
  await pipeline(createReadStream(file), sum);
  return sum.digest('hex');
}

/**
 * Resolves with true once `file` is there from `url`, or false when a whole one already was. The download
 * goes to a file of its own name, and takes the real name only once its checksum is right, so the server
 * never reads half a file or another one. `begin` is called before a download, `progress` at every tenth.
 * With `verify` a file that is already there must have the right content too, not only the right size.
 */
export async function download({
  url,
  file,
  bytes,
  sha256,
  verify = false,
  request = fetch,
  now = Date.now,
  begin = () => {},
  progress = () => {},
}) {
  const folder = path.dirname(file);
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  // What a download that was stopped left behind. One still being written belongs to another run.
  for (const name of await fs.readdir(folder)) {
    if (!name.startsWith(`${path.basename(file)}.part`)) continue;
    const left = path.join(folder, name);
    const found = await fs.stat(left).catch(() => null); // that other run may just have finished
    if (found && now() - found.mtimeMs > STALE_MS) await fs.rm(left, { force: true });
  }
  const there = await fs.stat(file).catch(() => null);
  if (there && !there.isFile()) throw new Error(`${file} is not a file. Remove it, then run this again.`);
  if (there?.size === bytes && (!verify || (await sha256Of(file)) === sha256)) return false;
  begin();
  const part = `${file}.part-${randomUUID()}`;
  try {
    const res = await request(url);
    if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
    const sum = createHash('sha256');
    let got = 0;
    let tenths = 0;
    const checked = new Transform({
      transform(chunk, _encoding, done) {
        sum.update(chunk);
        got += chunk.length;
        const done10 = Math.min(10, Math.floor((got * 10) / bytes));
        if (done10 > tenths) progress((tenths = done10) * 10);
        done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body), checked, createWriteStream(part, { flags: 'wx', mode: 0o600 }));
    if (sum.digest('hex') !== sha256) throw new Error('the download is not the expected file; nothing was kept');
    await fs.rename(part, file);
  } catch (e) {
    await fs.rm(part, { force: true });
    throw e;
  }
  return true;
}
