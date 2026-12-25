import { describe, expect, test } from 'vitest';
import { matches } from './findSongs';

const SONG = { title: 'Lối Nhỏ', artist: 'Đen Vâu' };

describe('matches', () => {
  test('matches an empty or blank query', () => {
    expect(matches(SONG, '')).toBe(true);
    expect(matches(SONG, '   ')).toBe(true);
  });

  test('matches words in any order across title and artist', () => {
    expect(matches({ title: 'Blue Train', artist: 'John Coltrane' }, 'coltrane blue')).toBe(true);
    expect(matches({ title: 'Blue Train', artist: 'John Coltrane' }, 'train john')).toBe(true);
    expect(matches({ title: 'Blue Train', artist: 'John Coltrane' }, 'blue green')).toBe(false);
  });

  test('ignores case', () => {
    expect(matches({ title: 'Blue Train', artist: 'John Coltrane' }, 'BLUE coltrane')).toBe(true);
  });

  test('ignores accents and Vietnamese đ/Đ', () => {
    expect(matches(SONG, 'den vau')).toBe(true);
    expect(matches(SONG, 'loi nho')).toBe(true);
    expect(matches(SONG, 'ĐEN loi')).toBe(true);
    expect(matches({ title: 'Café', artist: 'Mỹ Tâm' }, 'cafe my tam')).toBe(true);
    expect(matches({ title: 'Đường về', artist: 'Test' }, 'duong ve')).toBe(true);
  });
});
