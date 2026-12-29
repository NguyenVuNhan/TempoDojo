/** Returns true only when the explicit `?audio-trial=1` trial parameter is set. */
export function isAudioTrialSearch(search: string): boolean {
  return new URLSearchParams(search).get('audio-trial') === '1';
}
