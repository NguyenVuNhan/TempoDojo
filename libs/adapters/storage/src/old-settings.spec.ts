import 'fake-indexeddb/auto';
import { DEFAULT_SETTINGS, type MetronomeSettings } from '@tempodojo/core-metronome';
import { TempoDojoDb } from './db';
import { createPresetRepositoryFromDb } from './preset-repository';

let dbCounter = 0;
const fresh = () => {
  const db = new TempoDojoDb(`tempodojo-old-settings-test-${++dbCounter}`);
  return { db, repo: createPresetRepositoryFromDb(db) };
};

describe('old settings and per-note between storage', () => {
  it('loads a last-settings row without between as between: null', async () => {
    const { db, repo } = fresh();
    const old: Partial<MetronomeSettings> = { ...DEFAULT_SETTINGS, bpm: 92, subdivision: 2 };
    delete old.between;
    await db.kv.put({ key: 'lastSettings', value: old });

    expect(await repo.loadLast()).toEqual({
      ...DEFAULT_SETTINGS,
      bpm: 92,
      subdivision: 2,
      between: null,
    });
  });

  it('saves and reloads a mixed between pattern unchanged', async () => {
    const { repo } = fresh();
    const mixed: MetronomeSettings = {
      ...DEFAULT_SETTINGS,
      subdivision: 2,
      between: ['accent', 'ghost', 'normal', 'mute'],
    };
    await repo.saveLast(mixed);

    expect(await repo.loadLast()).toEqual(mixed);
  });
});
