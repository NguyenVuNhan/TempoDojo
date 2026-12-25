export function isYouTubeLink(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  if (!hasScheme && (trimmed.startsWith('/') || /^[a-z][a-z0-9+-]*:/i.test(trimmed))) {
    return false;
  }

  let url: URL;
  try {
    url = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    return false;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;

  const host = url.hostname.toLowerCase();
  return (
    host === 'youtube.com' ||
    host === 'youtu.be' ||
    (host.endsWith('.youtube.com') && !host.startsWith('.') && !host.includes('..'))
  );
}
