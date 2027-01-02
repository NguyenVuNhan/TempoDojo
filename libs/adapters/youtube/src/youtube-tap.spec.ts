import type { createYouTubePlayer as Create } from './youtube-player';

/** YouTube's player, with the frame a finger can go into. */
class FakeYT {
  static last: FakeYT;
  frame = { tag: 'iframe' };
  constructor(_el: unknown, readonly options: { events: { onReady(): void; onStateChange(e: { data: number }): void } }) {
    FakeYT.last = this;
  }
  getIframe = () => this.frame;
  isMuted = () => false;
  destroy = () => undefined;
  state = (data: number) => this.options.events.onStateChange({ data });
}

let page: { activeElement: unknown };
let keys: Set<(e: { key: string }) => void>;
let made: Element[];
let create: typeof Create;

interface Element {
  tabIndex?: number;
  style: Record<string, string>;
  removed: boolean;
  appendChild: () => undefined;
  remove: () => void;
  focus: () => void;
}
const element = (): Element => {
  const el: Element = {
    style: {},
    removed: false,
    appendChild: () => undefined,
    remove: () => {
      el.removed = true;
    },
    focus: () => {
      page.activeElement = el;
    },
  };
  return el;
};

beforeEach(async () => {
  vi.useFakeTimers();
  keys = new Set();
  made = [];
  page = { activeElement: null };
  vi.stubGlobal('window', {
    YT: { Player: FakeYT },
    addEventListener: (type: string, cb: (e: { key: string }) => void) => type === 'keydown' && keys.add(cb),
    removeEventListener: (type: string, cb: (e: { key: string }) => void) => type === 'keydown' && keys.delete(cb),
  });
  vi.stubGlobal(
    'document',
    Object.assign(page, {
      createElement: () => {
        const el = element();
        made.push(el);
        return el;
      },
      head: element(),
    }),
  );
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
  const taps = vi.fn();
  const listen = () => {
    assert.isDefined(video.onTap);
    return video.onTap(taps);
  };
  /** A finger goes into the picture. */
  const touch = async (ms = 50) => {
    page.activeElement = yt.frame;
    await vi.advanceTimersByTimeAsync(ms);
  };
  return { video, yt, taps, listen, touch };
};

describe('onTap', () => {
  it('says so once per time the focus goes into the frame, and takes the focus back', async () => {
    const { yt, taps, listen, touch } = await open();
    listen();
    await vi.advanceTimersByTimeAsync(500);
    expect(taps).not.toHaveBeenCalled();
    await touch();
    expect(taps).toHaveBeenCalledTimes(1);
    expect(page.activeElement).not.toBe(yt.frame);
    const ours = page.activeElement as Element;
    expect(ours.tabIndex).toBe(-1);
    await vi.advanceTimersByTimeAsync(500);
    expect(taps).toHaveBeenCalledTimes(1);
    await touch();
    expect(taps).toHaveBeenCalledTimes(2);
  });

  const press = (key: string) => {
    for (const cb of keys) cb({ key });
  };

  it('leaves focus that came in with Tab in the frame, for as long as it stays there', async () => {
    const { yt, taps, listen, touch } = await open();
    listen();
    press('Tab');
    await touch(5000);
    expect(taps).not.toHaveBeenCalled();
    expect(page.activeElement).toBe(yt.frame);
    // Once it has left, a finger counts again.
    page.activeElement = null;
    await vi.advanceTimersByTimeAsync(100);
    await touch();
    expect(taps).toHaveBeenCalledTimes(1);
  });

  it.each([' ', 'l', 'ArrowRight'])('takes a finger right after another key (%j)', async (key) => {
    const { yt, taps, listen, touch } = await open();
    listen();
    press(key);
    await touch();
    expect(taps).toHaveBeenCalledTimes(1);
    expect(page.activeElement).not.toBe(yt.frame);
  });

  it('takes a finger a moment after Tab went somewhere else', async () => {
    const { taps, listen, touch } = await open();
    listen();
    press('Tab');
    await vi.advanceTimersByTimeAsync(400);
    await touch();
    expect(taps).toHaveBeenCalledTimes(1);
  });

  it('looks only while someone listens', async () => {
    const { yt, taps, listen, touch } = await open();
    expect(vi.getTimerCount()).toBe(0);
    const off = listen();
    expect(vi.getTimerCount()).toBe(1);
    await touch();
    const ours = page.activeElement as Element;
    off();
    expect(vi.getTimerCount()).toBe(0);
    expect(keys.size).toBe(0);
    expect(ours.removed).toBe(true);
    await touch(500);
    expect(taps).toHaveBeenCalledTimes(1);
    expect(page.activeElement).toBe(yt.frame);
  });

  it('stops looking on destroy', async () => {
    const { video, taps, listen, touch } = await open();
    listen();
    video.destroy();
    expect(vi.getTimerCount()).toBe(0);
    expect(keys.size).toBe(0);
    await touch(500);
    expect(taps).not.toHaveBeenCalled();
  });
});

describe('a skip by YouTube, while taps are listened for', () => {
  const heardBy = async (states: number[], listening = true) => {
    const { video, yt, listen } = await open();
    const heard: boolean[] = [];
    video.onPlaying((p) => heard.push(p));
    if (listening) listen();
    for (const state of states) {
      yt.state(state);
      await vi.advanceTimersByTimeAsync(20);
    }
    await vi.advanceTimersByTimeAsync(500);
    return heard;
  };

  it('is not a pause: paused, buffering, playing', async () => {
    expect(await heardBy([1, 2, 3, 1])).toEqual([true, true]);
  });

  it('a real pause is still one, and one that ends a skip too', async () => {
    expect(await heardBy([1, 2])).toEqual([true, false]);
  });

  it('a pause after buffering counts', async () => {
    expect(await heardBy([1, 2, 3, 2])).toEqual([true, false]);
  });

  it('without anyone listening a pause is told at once', async () => {
    const { video, yt } = await open();
    const heard: boolean[] = [];
    video.onPlaying((p) => heard.push(p));
    yt.state(2);
    expect(heard).toEqual([false]);
  });
});
