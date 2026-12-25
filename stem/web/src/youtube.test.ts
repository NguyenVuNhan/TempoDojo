import { describe, expect, test } from 'vitest';
import { isYouTubeLink } from './youtube';

describe('isYouTubeLink', () => {
  test('accepts youtube.com, youtu.be, and youtube.com subdomains with or without http(s)', () => {
    expect(isYouTubeLink('https://youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeLink('http://youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeLink('youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeLink('m.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeLink('music.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeLink('https://youtu.be/dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeLink('youtu.be/dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeLink('HTTPS://WWW.YOUTUBE.COM/watch?v=abc')).toBe(true);
  });

  test('trims leading and trailing whitespace', () => {
    expect(isYouTubeLink('  https://youtu.be/dQw4w9WgXcQ  ')).toBe(true);
    expect(isYouTubeLink('\n\twww.youtube.com/watch?v=abc\t\n')).toBe(true);
  });

  test('rejects empty strings and multi-token text', () => {
    expect(isYouTubeLink('')).toBe(false);
    expect(isYouTubeLink('   ')).toBe(false);
    expect(isYouTubeLink('https://youtu.be/abc https://youtu.be/def')).toBe(false);
    expect(isYouTubeLink('watch https://youtube.com/watch?v=abc')).toBe(false);
    expect(isYouTubeLink('https://youtu.be/abc\tfoo')).toBe(false);
    expect(isYouTubeLink('https://youtu.be/abc\nbar')).toBe(false);
  });

  test('rejects non-YouTube hosts and lookalike domains', () => {
    expect(isYouTubeLink('https://evil-youtube.com/watch?v=abc')).toBe(false);
    expect(isYouTubeLink('https://youtube.com.evil.com/watch?v=abc')).toBe(false);
    expect(isYouTubeLink('https://www.youtu.be/abc')).toBe(false);
    expect(isYouTubeLink('https://vimeo.com/12345')).toBe(false);
    expect(isYouTubeLink('https://example.com/?url=https://youtube.com/watch?v=abc')).toBe(false);
    expect(isYouTubeLink('https://youtube.com@evil.com/watch?v=abc')).toBe(false);
  });

  test('rejects non-http(s) schemes', () => {
    expect(isYouTubeLink('ftp://youtube.com/watch?v=abc')).toBe(false);
    expect(isYouTubeLink('javascript:alert(1)')).toBe(false);
    expect(isYouTubeLink('mailto:test@youtube.com')).toBe(false);
  });
});
