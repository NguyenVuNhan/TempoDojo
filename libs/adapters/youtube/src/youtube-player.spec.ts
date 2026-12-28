import type { createYouTubePlayer as Create } from './youtube-player';

/** Enough of the page for the adapter: elements, a head that swallows the script, and YouTube's player. */
class FakeYT {
  static last: FakeYT;
  calls: string[] = [];
  muted = false;
  constructor(_el: unknown, readonly options: { playerVars?: { controls?: 0 | 1 }; events: { onReady(): void; onStateChange(e: { data: number }): void } }) {
    FakeYT.last = this;
  }
  playVideo = () => this.calls.push('play');
  pauseVideo = () => this.calls.push('pause');
  seekTo = (s: number) => this.calls.push(`seek ${s}`);
  mute = () => {
    this.muted = true;
  };
  unMute = () => {
    this.muted = false;
  };
  isMuted = () => this.muted;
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
  vi.useRealTimers();
});

const open = async () => {
  const video = create(element() as never, 'id');
  await Promise.resolve();
  await Promise.resolve();
  const yt = FakeYT.last;
  yt.options.events.onReady();
  await video.ready;
  const heard: string[] = [];
  video.onPlaying((p) => heard.push(p ? 'playing' : 'stopped'));
  video.onEnded?.(() => heard.push('ended'));
  return { video, yt, heard };
};

describe('createYouTubePlayer', () => {
  it("opens without YouTube's own controls", async () => {
    const { yt } = await open();
    expect(yt.options.playerVars?.controls).toBe(0);
  });

  it('reports the end before the stop', async () => {
    const { yt, heard } = await open();
    yt.state(1);
    yt.state(0);
    expect(heard).toEqual(['playing', 'ended', 'stopped']);
  });

  it('a jump in a video nobody started shows the moment, silently and paused', async () => {
    const { video, yt, heard } = await open();
    video.seek(30);
    video.seek(40);
    expect(yt.muted).toBe(true);
    yt.state(1);
    expect(yt.calls).toEqual(['seek 30', 'seek 40', 'pause']);
    yt.state(2);
    expect(yt.muted).toBe(false);
    expect(heard).toEqual([]);
    video.play();
    yt.state(1);
    expect(heard).toEqual(['playing']);
  });

  it('Play pressed during that jump plays, with sound', async () => {
    const { video, yt, heard } = await open();
    video.seek(30);
    video.play();
    expect(yt.muted).toBe(false);
    yt.state(1);
    expect(yt.calls).toEqual(['seek 30', 'play']);
    expect(heard).toEqual(['playing']);
  });

  it('gives up on a load that never answers, and clears the way for another try', async () => {
    vi.useFakeTimers();
    Object.defineProperty(page, 'YT', { value: { loading: 1 }, writable: true, configurable: false });
    const { ready } = create(element() as never, 'id');
    const failed = expect(ready).rejects.toMatchObject({ code: 'unavailable' });
    await vi.advanceTimersByTimeAsync(15_000);
    await failed;
    expect(page.YT).toBeUndefined();
  });
});
