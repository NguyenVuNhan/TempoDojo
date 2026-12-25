export const ALLOWED_EXTENSIONS = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.mp4'] as const;
export const ACCEPT_AUDIO = `audio/*,video/mp4,${ALLOWED_EXTENSIONS.join(',')}`;
export const MAX_SONG_MB = 300;
export const LARGEST_SONG = MAX_SONG_MB * 1_000_000;
export const WRONG_TYPE = 'Use an MP3, WAV, FLAC, M4A, OGG or MP4 file.';
export const TOO_BIG = `This file is too big. The limit is ${MAX_SONG_MB} MB.`;
export const SONG_LIMIT_TEXT = `MP3, WAV, FLAC, M4A, OGG or MP4, up to ${MAX_SONG_MB} MB`;

const ALLOWED_SET = new Set<string>(ALLOWED_EXTENSIONS);

function extensionOf(filename: string): string {
  const base = filename.replace(/\\/g, '/').split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

export function refusal(file: File): string | null {
  if (!ALLOWED_SET.has(extensionOf(file.name))) return WRONG_TYPE;
  if (file.size > LARGEST_SONG) return TOO_BIG;
  return null;
}

export function isRefusalMessage(message: string): boolean {
  return message === WRONG_TYPE || message === TOO_BIG;
}
