// @vitest-environment node
// jsdom cannot read back a zip, so this runs in Node.
import 'fake-indexeddb/auto';
import { createDexieRepositories, exportBackup, importBackup, readBackup } from '@tempodojo/storage';

const NOW = 1_800_000_000_000;

it('keeps the use of speeds out of a backup, made or restored', async () => {
  const repos = createDexieRepositories(crypto.randomUUID());
  const row = { '80': { sec: 40, at: NOW } };
  await repos.kv.set('speed-use', row);

  const zip = await exportBackup(repos);
  expect(await repos.kv.get('speed-use')).toEqual(row);
  const data = await readBackup(zip);
  expect(JSON.stringify({ ...data, files: [] })).not.toContain('speed-use');

  const later = { '65': { sec: 12, at: NOW } };
  await repos.kv.set('speed-use', later);
  await importBackup(repos, data);
  expect(await repos.kv.get('speed-use')).toEqual(later);
  repos.db.close();
});
