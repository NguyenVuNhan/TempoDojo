/** Numbers from the server in words, for the owner's pages. */

const DAY_MS = 24 * 60 * 60 * 1000;

/** `seconds` since 1970. */
export function dayOf(seconds: number | null): string {
  if (seconds === null) return 'Never';
  const day = new Date(seconds * 1000);
  const midnight = new Date().setHours(0, 0, 0, 0);
  const days = Math.round((midnight - new Date(day).setHours(0, 0, 0, 0)) / DAY_MS);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function sizeOf(bytes: number): string {
  const mb = bytes / 1e6;
  if (mb >= 999.5) return `${(mb / 1000).toFixed(1)} GB`;
  return mb > 0 && mb < 1 ? 'Under 1 MB' : `${Math.round(mb)} MB`;
}

export const playsOf = (plays: number) => `${plays} ${plays === 1 ? 'play' : 'plays'}`;
export const songsOf = (songs: number) => `${songs} ${songs === 1 ? 'song' : 'songs'}`;
