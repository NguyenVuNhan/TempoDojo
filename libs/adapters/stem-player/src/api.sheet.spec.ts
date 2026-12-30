import { createStemApi } from './api';

const news = { state: 'ready', run: 'r1', marksAt: 12 };
const base = { at: 11, bar: [0, 2], base: 'r1' };
const marks = [
  { ...base, id: '1', say: 'is', t: 0, kind: 'tom.low' },
  { ...base, id: '2', say: 'not', t: 1, kind: 'snare' },
  { ...base, id: '3', say: 'right', notes: [[0, 'tom.low']] },
  { ...base, id: '4', say: 'draft' },
  { ...base, id: '5', say: 'undo', of: '4' },
];
const answer = { ...news, hits: [[1, 'other.detail', 0.5, 0.7]], doubt: null, marks };

function setup(value: unknown) {
  const ask = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(value));
  return { ask, api: createStemApi(ask) };
}

describe('sheet API', () => {
  it('recognizes news on add and song independently of sections', async () => {
    const song = { id: 'a', status: 'ready' };
    const { api } = setup({ ...song, sheet: { ...news, extra: true }, sections: false });
    expect(await api.add('v')).toEqual({ ...song, sheet: news });
    expect(await api.song('a')).toEqual({ ...song, sheet: news });
    for (const sheet of [undefined, null, { ...news, run: 4 }, { ...news, state: 'bad' }, { ...news, marksAt: '0' }]) {
      expect(await setup({ ...song, sheet }).api.song('a')).toEqual(song);
    }
  });

  it('gets all mark kinds and sends only marks, ignoring new fields', async () => {
    const { ask, api } = setup({ ...answer, more: 1, marks: marks.map(m => ({ ...m, more: 2 })) });
    const got = await api.sheet('a/b');
    expect(got).toEqual(answer);
    expect(ask).toHaveBeenCalledWith('/api/stem/songs/a%2Fb/sheet', expect.objectContaining({ method: 'GET' }));
    ask.mockResolvedValueOnce(Response.json({ kept: ['1'], marksAt: 13, more: 1 }));
    expect(await api.saveMarks('a/b', got.marks)).toEqual({ kept: ['1'], marksAt: 13 });
    expect(ask).toHaveBeenLastCalledWith('/api/stem/songs/a%2Fb/sheet', expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ marks: got.marks }),
    }));
  });

  it.each([
    { hits: [[1, 'kick', 1]] }, { hits: [[1, 'kick', '1', 1]] }, { doubt: 'unknown' },
    { marksAt: null }, { marks: null }, { marks: [{ ...marks[0], bar: [1] }] },
    { marks: [{ ...marks[1], t: '1' }] }, { marks: [{ ...marks[2], notes: [[0]] }] },
    { marks: [{ ...marks[3], say: 'skip' }] }, { marks: [{ ...marks[4], of: 42 }] },
  ])('rejects malformed answers %j', async patch => {
    await expect(setup({ ...answer, ...patch }).api.sheet('a')).rejects.toMatchObject({ kind: 'away' });
  });

  it.each([{ kept: ['1'] }, { kept: [1], marksAt: 4 }])('rejects malformed receipts %j', async receipt => {
    await expect(setup(receipt).api.saveMarks('a', [])).rejects.toMatchObject({ kind: 'away' });
  });
});
