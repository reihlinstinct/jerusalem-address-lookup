import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('the build refuses a modified pinned index before parsing or loading more files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lookup-pin-'));
  try {
    await mkdir(join(root, 'app', 'src', 'main', 'assets'), {recursive: true});
    await writeFile(join(root, 'app', 'src', 'main', 'assets', 'address-index.json'), '{"version":1}');
    const build = fileURLToPath(new URL('../scripts/build-data.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [build, root], {encoding: 'utf8', timeout: 5_000});
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Pinned source mismatch: app\/src\/main\/assets\/address-index.json/);
    assert.doesNotMatch(result.stdout, /Verified and built/);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});
