import { describe, expect, test } from 'vitest';
import { LARGEST_SONG, TOO_BIG, WRONG_TYPE, refusal } from './songFiles';

function fakeFile(name: string, size = 100): File {
  const file = new File(['x'], name, { type: 'application/octet-stream' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

describe('refusal', () => {
  test.each(['a.mp3', 'a.wav', 'a.flac', 'a.m4a', 'a.ogg', 'a.mp4', 'CLIP.MP4', 'A.MP3', 'dir\\Track.FLAC'])(
    'allows %s',
    (name) => {
      expect(refusal(fakeFile(name))).toBeNull();
    },
  );

  test.each(['notes.txt', 'script.exe', 'noext', '.mp3', 'song.aac'])(
    'refuses %s with the server message',
    (name) => {
      expect(refusal(fakeFile(name))).toBe(WRONG_TYPE);
    },
  );

  test('allows files at the limit and refuses files just above it', () => {
    expect(refusal(fakeFile('ok.mp3', LARGEST_SONG))).toBeNull();
    expect(refusal(fakeFile('big.mp3', LARGEST_SONG + 1))).toBe(TOO_BIG);
  });
});
