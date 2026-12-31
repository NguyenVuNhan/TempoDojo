import { createStemApi } from './api';

const news = { state: 'ready', run: 'a', marksAt: 15, writes: 2 };
const base = { bar: [0, 2], at: 10, base: 'a' };
const hit = { ...base, id: 't', say: 'is', kind: 'tom.mid', also: ['tom.low'], t: 1, signs: ['buzz', 'future'] };
const right = { ...base, id: 'r', say: 'right', notes: [[1, 'tom.mid'], [1, 'tom.low']], signs: [[0, ['buzz']]] };
const swell = { ...base, id: 's', say: 'swell', t: 0, to: 2, way: 'louder' };
const answer = { ...news, hits: [], marks: [hit, right], swells: [swell], doubt: null };

function api(data: unknown) {
  return createStemApi(async () => Response.json(data));
}

it('reads writes on news, joins both lists and skips only unknown statements', async () => {
  const song = { id: 'song', status: 'ready', sheet: news };
  expect(await api(song).song('song')).toEqual(song);
  const marks = [hit, { ...base, id: 'x', say: 'skip' }, right];
  expect(await api({ ...answer, marks }).sheet('song')).toEqual({
    ...news, hits: [], marks: [hit, right, swell], doubt: null,
  });
});

it.each([
  { marks: [{ ...hit, signs: [1] }] },
  { marks: [{ ...hit, also: ['tom.mid'] }] },
  { marks: [{ ...hit, also: ['kick'] }] },
  { marks: [{ ...right, signs: [[2, ['accent']]] }] },
  { marks: [{ ...right, signs: [[1, []], [0, []]] }] },
  { marks: [{ ...right, signs: [[1, 'flam']] }] },
  { swells: [{ ...swell, to: 0 }] },
  { swells: [{ ...swell, way: 'up' }] },
  { swells: false },
])('still refuses malformed known data %j', async patch => {
  await expect(api({ ...answer, ...patch }).sheet('song')).rejects.toMatchObject({ kind: 'away' });
});
