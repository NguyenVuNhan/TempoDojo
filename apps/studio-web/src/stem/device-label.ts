/** Short device name sent when activating a code. */
export function deviceLabel(
  nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>,
  installed: boolean,
): string {
  const ua = nav.userAgent;
  let base: string;
  if (/iPhone/i.test(ua)) {
    base = 'iPhone';
  } else if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && nav.maxTouchPoints > 1)) {
    base = 'iPad';
  } else if (/Android/i.test(ua)) {
    base = 'Android';
  } else if (/Windows/i.test(ua)) {
    base = 'Windows';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    base = 'Mac';
  } else {
    base = 'Browser';
  }
  return installed ? `${base} app` : base;
}
