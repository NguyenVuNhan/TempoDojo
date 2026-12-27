import type { createYouTubePlayer as Create } from './youtube-player';

class FakeYT {
  static last: FakeYT;
  calls: string[] = [];
  muted = false;
  /** Overrides isMuted() to model YouTube reporting stale state right after mute(). */
  reportedMuted: boolean | null = null;
  constructor(_el: unknown, readonly options: { events: { onReady(): void; onStateChange(e: { data: number }): void } }) {
    FakeYT.last = this;
  }
  playVideo = () => this.calls.push('play');
  pauseVideo = () => this.calls.push('pause');
  seekTo = (s: number) => this.calls.push(`seek ${s}`);
  mute = () => {
    this.calls.push('mute');
    this.muted = true;
  };
  unMute = () => {
    this.calls.push('unMute');
    this.muted = false;
  };
  isMuted = () => this.reportedMuted ?? this.muted;
  destroy = () => undefined;
  state = (data: number) => this.options.events.onStateChange({ data });
}

const element = () => ({ appendChild: () => undefined, remove: () => undefined });
let page: { YT?: unknown };
let create: typeof Create;

beforeEach(async () => {
  page = { YT: { Player: FakeYT } };
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', { createElement: element, head: element() });
  vi.resetModules();
  ({ createYouTubePlayer: create } = await import('./youtube-player'));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const open = async () => {
  const video = create(element() as never, 'id');
  await Promise.resolve();
  await Promise.resolve();
  const yt = FakeYT.last;
  yt.options.events.onReady();
  await video.ready;
  return { video, yt };
};

describe('createYouTubePlayer mute', () => {
  it('mutes when ready if mute was called before ready', async () => {
    const video = create(element() as never, 'id');
    video.mute?.();
    await Promise.resolve();
    await Promise.resolve();
    const yt = FakeYT.last;
    expect(yt.calls).toEqual([]);
    expect(yt.muted).toBe(false);

    yt.options.events.onReady();
    await video.ready;
    expect(yt.calls).toEqual(['mute']);
    expect(yt.muted).toBe(true);
  });

  it('does not call mute again on ready if the player is already muted', async () => {
    const video = create(element() as never, 'id');
    await Promise.resolve();
    await Promise.resolve();
    const yt = FakeYT.last;
    yt.muted = true;
    video.mute?.();

    yt.options.events.onReady();
    await video.ready;
    expect(yt.calls).toEqual([]);
  });

  it('never unmutes on seek then play while isMuted() still reports false', async () => {
    const { video, yt } = await open();
    yt.reportedMuted = false;
    video.mute?.();
    expect(yt.muted).toBe(true);

    video.seek(30);
    video.play();
    expect(yt.calls).not.toContain('unMute');
    expect(yt.muted).toBe(true);
    expect(yt.calls).toContain('seek 30');
    expect(yt.calls).toContain('play');
  });

  it('never unmutes when a quiet seek settles while isMuted() still reports false', async () => {
    const { video, yt } = await open();
    yt.reportedMuted = false;
    video.mute?.();

    video.seek(30);
    yt.state(1);
    yt.state(2);
    video.play();
    expect(yt.calls).not.toContain('unMute');
    expect(yt.muted).toBe(true);
    expect(yt.calls).toContain('pause');
    expect(yt.calls).toContain('play');
  });

  it('never unmutes when mute is called after a quiet seek starts', async () => {
    const { video, yt } = await open();
    video.seek(30);
    video.mute?.();
    video.play();
    expect(yt.calls).not.toContain('unMute');
    expect(yt.muted).toBe(true);
  });

  it('silences the player again when mute is called after the listener turned sound on', async () => {
    const { video, yt } = await open();
    video.mute?.();
    expect(yt.calls).toEqual(['mute']);
    expect(yt.muted).toBe(true);

    video.mute?.();
    expect(yt.calls).toEqual(['mute']);

    yt.muted = false;
    video.mute?.();
    expect(yt.calls).toEqual(['mute', 'mute']);
    expect(yt.muted).toBe(true);
  });

  it('keeps the same calls as before without mute', async () => {
    const { video, yt } = await open();
    video.seek(30);
    yt.state(1);
    yt.state(2);
    video.play();
    expect(yt.calls).toEqual(['mute', 'seek 30', 'pause', 'unMute', 'play']);
    expect(yt.muted).toBe(false);
  });
});
