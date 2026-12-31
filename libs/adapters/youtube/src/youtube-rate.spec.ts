import type { createYouTubePlayer as Create } from './youtube-player';

class FakeYT {
  static last: FakeYT;
  speed = 1;
  constructor(
    _el: unknown,
    readonly options: { events: { onReady(): void; onPlaybackRateChange?(e: { data: number }): void } },
  ) {
    FakeYT.last = this;
  }
  getPlaybackRate = () => this.speed;
  destroy = () => undefined;
  /** What YouTube does when its speed changes, asked for or not. */
  change(speed: number) {
    this.speed = speed;
    this.options.events.onPlaybackRateChange?.({ data: speed });
  }
}

const element = () => ({ appendChild: () => undefined, remove: () => undefined });
let create: typeof Create;

beforeEach(async () => {
  vi.stubGlobal('window', { YT: { Player: FakeYT } });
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
  const heard: number[] = [];
  const off = video.onRate?.((rate) => heard.push(rate));
  const ready = async () => {
    yt.options.events.onReady();
    await video.ready;
  };
  return { video, yt, heard, off, ready };
};

describe('createYouTubePlayer speed', () => {
  it('says 1 before it is ready', async () => {
    const { video, yt } = await open();
    yt.speed = 0.5;
    expect(video.rate?.()).toBe(1);
  });

  it('says the speed YouTube plays', async () => {
    const { video, yt, ready } = await open();
    await ready();
    yt.speed = 0.85;
    expect(video.rate?.()).toBe(0.85);
  });

  it('passes on every change, also one nobody asked for', async () => {
    const { yt, heard, ready } = await open();
    await ready();
    yt.change(0.8);
    yt.change(1.5);
    expect(heard).toEqual([0.8, 1.5]);
  });

  it('stops passing changes on to a listener that left', async () => {
    const { yt, heard, off, ready } = await open();
    await ready();
    off?.();
    yt.change(0.8);
    expect(heard).toEqual([]);
  });

  it('stops passing changes on after destroy', async () => {
    const { video, yt, heard, ready } = await open();
    await ready();
    video.destroy();
    yt.change(0.8);
    expect(heard).toEqual([]);
  });
});
