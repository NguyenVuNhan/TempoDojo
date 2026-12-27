import { PictureFollower } from './picture-follower';
import { FakeEngine, FakePicture } from './test-fakes';

function makeClock(start = 0) {
  let current = start;
  return {
    now: () => current,
    advance(ms: number) {
      current += ms;
    },
  };
}

function runLooks(clock: { advance(ms: number): void }, follower: PictureFollower, count: number, stepMs = 250) {
  for (let i = 0; i < count; i++) {
    follower.look();
    clock.advance(stepMs);
  }
}

describe('PictureFollower', () => {
  it.each([0.06, -0.06])('leaves a %s s difference alone', (offsetSec) => {
    const clock = makeClock();
    const picture = new FakePicture(clock.now);
    picture.setTime(10 + offsetSec);
    picture.play();
    const wanted = () => 10 + clock.now() / 1000;
    const follower = new PictureFollower(picture, wanted, () => 1, clock.now);

    runLooks(clock, follower, 40);

    expect(picture.seeks).toEqual([]);
  });

  it('corrects a 400 ms offset, and with a 700 ms seek time the second correction ends within 100 ms', () => {
    const clock = makeClock();
    const picture = new FakePicture(clock.now, 700);
    picture.setTime(10);
    picture.play();
    const wanted = () => 10.4 + clock.now() / 1000;
    const follower = new PictureFollower(picture, wanted, () => 1, clock.now);

    const seekTimes: number[] = [];
    const origSeek = picture.seek.bind(picture);
    picture.seek = (sec: number) => {
      seekTimes.push(clock.now());
      origSeek(sec);
    };

    runLooks(clock, follower, 40);

    expect(seekTimes).toHaveLength(2);
    expect(seekTimes[1] - seekTimes[0]).toBe(3000);
    expect(Math.abs(picture.time() - wanted())).toBeLessThan(0.1);
  });

  it('ignores readings within 1000 ms after a jump', () => {
    const clock = makeClock();
    let picTime = 10;
    const seeks: number[] = [];
    const picture = {
      time: () => picTime,
      duration: () => 240,
      seek: (sec: number) => {
        seeks.push(sec);
      },
    };
    const follower = new PictureFollower(picture, () => 10, () => 1, clock.now);

    follower.jump();
    expect(seeks).toEqual([10.3]);

    // Wild readings during the 1000 ms settle window must not affect lead.
    picTime = 9;
    clock.advance(250);
    follower.look();
    clock.advance(250);
    follower.look();
    clock.advance(250);
    follower.look();

    // After 1000 ms the picture is right on target; lead stays 0.3.
    picTime = 10;
    clock.advance(250);
    follower.look();
    clock.advance(250);
    follower.look();
    clock.advance(250);
    follower.look();

    follower.jump();
    expect(seeks[1]).toBeCloseTo(10.3, 6);
  });

  it('clamps the learned lead between 0 and 1.5 s', () => {
    const clock = makeClock();
    let picTime = 10;
    const seeks: number[] = [];
    const picture = {
      time: () => picTime,
      duration: () => 240,
      seek: (sec: number) => {
        seeks.push(sec);
      },
    };
    const follower = new PictureFollower(picture, () => 10, () => 1, clock.now);

    // Picture far behind -> lead clamps at 1.5
    follower.jump();
    picTime = 5;
    clock.advance(1000);
    runLooks(clock, follower, 3);
    follower.jump();
    expect(seeks.at(-1)).toBeCloseTo(11.5, 6);

    // Picture far ahead -> lead clamps at 0
    picTime = 15;
    clock.advance(1000);
    runLooks(clock, follower, 3);
    follower.jump();
    expect(seeks.at(-1)).toBeCloseTo(10, 6);
  });

  it('does nothing on a single wild reading', () => {
    const clock = makeClock();
    let spike = 0;
    const seeks: number[] = [];
    const picture = {
      time: () => 10 + clock.now() / 1000 + spike,
      duration: () => 240,
      seek: (sec: number) => {
        seeks.push(sec);
      },
    };
    const wanted = () => 10 + clock.now() / 1000;
    const follower = new PictureFollower(picture, wanted, () => 1, clock.now);

    // Wild reading on the very first look
    spike = 2;
    follower.look();
    clock.advance(250);
    spike = 0;
    runLooks(clock, follower, 5);

    // Wild reading during steady state
    spike = -2;
    follower.look();
    clock.advance(250);
    spike = 0;
    runLooks(clock, follower, 5);

    expect(seeks).toEqual([]);
  });

  it('gives a standing-still picture 3 jumps 3 s apart and then one every 12 s', () => {
    const clock = makeClock();
    const picture = new FakePicture(clock.now);
    const seekTimes: number[] = [];
    const origSeek = picture.seek.bind(picture);
    picture.seek = (sec: number) => {
      seekTimes.push(clock.now());
      origSeek(sec);
    };
    const wanted = () => clock.now() / 1000;
    const follower = new PictureFollower(picture, wanted, () => 1, clock.now);

    runLooks(clock, follower, 140);

    expect(seekTimes.length).toBeGreaterThanOrEqual(5);
    const gaps = seekTimes.slice(1).map((t, i) => t - seekTimes[i]);
    expect(gaps.slice(0, 4)).toEqual([3000, 3000, 12_000, 12_000]);
  });

  it('backs off to 12 s when the picture ignores seeks too', () => {
    const clock = makeClock();
    const seekTimes: number[] = [];
    const picture = {
      time: () => 0,
      duration: () => 240,
      seek: () => {
        seekTimes.push(clock.now());
      },
    };
    const wanted = () => clock.now() / 1000;
    const follower = new PictureFollower(picture, wanted, () => 1, clock.now);

    runLooks(clock, follower, 140);

    expect(seekTimes.length).toBeGreaterThanOrEqual(5);
    const gaps = seekTimes.slice(1).map((t, i) => t - seekTimes[i]);
    expect(gaps.slice(0, 4)).toEqual([3000, 3000, 12_000, 12_000]);
  });

  it.each([0.5, 2])('keeps tolerance, lead learning and backoff at rate %s', (rate) => {
    // 60 ms real-time off is left alone
    {
      const clock = makeClock();
      const picture = new FakePicture(clock.now);
      picture.setRate(rate);
      picture.setTime(10 + 0.06 * rate);
      picture.play();
      const wanted = () => 10 + (clock.now() / 1000) * rate;
      const follower = new PictureFollower(picture, wanted, () => rate, clock.now);
      runLooks(clock, follower, 40);
      expect(picture.seeks).toEqual([]);
    }

    // 400 ms real-time off with 700 ms seek ends within 100 ms real time on second correction
    {
      const clock = makeClock();
      const picture = new FakePicture(clock.now, 700);
      picture.setRate(rate);
      picture.setTime(10);
      picture.play();
      const wanted = () => 10 + 0.4 * rate + (clock.now() / 1000) * rate;
      const follower = new PictureFollower(picture, wanted, () => rate, clock.now);
      runLooks(clock, follower, 40);
      expect(picture.seeks).toHaveLength(2);
      expect(Math.abs((picture.time() - wanted()) / rate)).toBeLessThan(0.1);
    }

    // Standing still gets 3 jumps 3 s apart, then one every 12 s
    {
      const clock = makeClock();
      const picture = new FakePicture(clock.now);
      picture.setRate(rate);
      const seekTimes: number[] = [];
      const origSeek = picture.seek.bind(picture);
      picture.seek = (sec: number) => {
        seekTimes.push(clock.now());
        origSeek(sec);
      };
      const wanted = () => (clock.now() / 1000) * rate;
      const follower = new PictureFollower(picture, wanted, () => rate, clock.now);
      runLooks(clock, follower, 140);
      const gaps = seekTimes.slice(1).map((t, i) => t - seekTimes[i]);
      expect(gaps.slice(0, 4)).toEqual([3000, 3000, 12_000, 12_000]);
    }
  });

  it('does nothing within 0.5 s of the picture end or beyond it', () => {
    const clock = makeClock();
    const picture = new FakePicture(clock.now);
    picture.length = 100;
    picture.setTime(50);

    let target = 99.5;
    const follower = new PictureFollower(picture, () => target, () => 1, clock.now);

    runLooks(clock, follower, 10);
    follower.jump();
    expect(picture.seeks).toEqual([]);

    target = 105;
    runLooks(clock, follower, 10);
    follower.jump();
    expect(picture.seeks).toEqual([]);

    // Just before the 0.5 s margin, it acts normally.
    target = 99.4;
    follower.jump();
    expect(picture.seeks).toHaveLength(1);
  });

  it('returns to 3 s cooldown after a jump helps following backoff', () => {
    const clock = makeClock();
    const picture = new FakePicture(clock.now);
    const seekTimes: number[] = [];
    const origSeek = picture.seek.bind(picture);
    picture.seek = (sec: number) => {
      seekTimes.push(clock.now());
      origSeek(sec);
    };
    let offset = 0;
    const wanted = () => offset + clock.now() / 1000;
    const follower = new PictureFollower(picture, wanted, () => 1, clock.now);

    // Stand still long enough to hit 3 jumps (backoff to 12 s).
    runLooks(clock, follower, 30);
    expect(seekTimes).toHaveLength(3);

    // Picture starts playing in sync right after the 3rd jump.
    picture.setTime(wanted());
    picture.play();
    runLooks(clock, follower, 20);
    expect(seekTimes).toHaveLength(3);

    // New drift later should jump with the 3 s cooldown, not 12 s.
    offset += 0.5;
    runLooks(clock, follower, 4);
    expect(seekTimes).toHaveLength(4);
    offset += 0.5;
    runLooks(clock, follower, 14);
    expect(seekTimes).toHaveLength(5);
    expect(seekTimes[4] - seekTimes[3]).toBe(3000);
  });

  it('drops old readings on rest while keeping the learned lead', () => {
    const clock = makeClock();
    const picture = new FakePicture(clock.now, 700);
    picture.setTime(10);
    picture.play();
    let shift = 0.4;
    const wanted = () => 10 + shift + clock.now() / 1000;
    const follower = new PictureFollower(picture, wanted, () => 1, clock.now);

    // Train lead to 0.7 s
    runLooks(clock, follower, 30);
    expect(picture.seeks).toHaveLength(2);
    const countAfterTrain = picture.seeks.length;

    // One bad reading in steady state, then rest, then another bad reading and two good ones.
    // Without rest, [0, -0.5, -0.5] would jump immediately.
    shift += 0.5;
    follower.look();
    clock.advance(250);
    follower.rest();
    follower.look();
    clock.advance(250);
    shift -= 0.5;
    runLooks(clock, follower, 3);
    expect(picture.seeks).toHaveLength(countAfterTrain);

    // Two bad readings into an empty buffer, then rest before a good reading arrives.
    // Without rest, [-0.5, -0.5, 0] would jump on the good reading.
    follower.rest();
    shift += 0.5;
    follower.look();
    clock.advance(250);
    follower.look();
    clock.advance(250);
    follower.rest();
    shift -= 0.5;
    runLooks(clock, follower, 3);
    expect(picture.seeks).toHaveLength(countAfterTrain);

    // Direct jump still uses the learned 0.7 s lead (not the initial 0.3 s)
    const beforeJump = wanted();
    follower.jump();
    expect(picture.seeks.at(-1)).toBeCloseTo(beforeJump + 0.7, 2);
  });
});

describe('test-fakes', () => {
  it('FakePicture moves with its clock, applies seekMs and emits events', () => {
    const clock = makeClock();
    const pic = new FakePicture(clock.now, 500);
    const playing: boolean[] = [];
    let errors = 0;
    pic.onPlaying((on) => playing.push(on));
    pic.onError(() => errors++);

    pic.play();
    clock.advance(1000);
    expect(pic.time()).toBeCloseTo(1, 5);

    pic.seek(10);
    clock.advance(400);
    expect(pic.time()).toBeCloseTo(10, 5);
    clock.advance(600);
    expect(pic.time()).toBeCloseTo(10.5, 5);

    pic.emitPlaying(false);
    clock.advance(1000);
    expect(pic.time()).toBeCloseTo(10.5, 5);

    pic.emitError();
    expect(playing).toEqual([true, false]);
    expect(errors).toBe(1);
  });

  it('FakeEngine moves with its clock, respects refuse and emits events', async () => {
    const clock = makeClock();
    const engine = new FakeEngine(clock.now);
    const events: string[] = [];
    for (const name of ['change', 'wrapped', 'ended', 'seek']) {
      engine.addEventListener(name, () => events.push(name));
    }

    engine.refuse = true;
    await engine.play();
    expect(engine.playing).toBe(false);

    engine.refuse = false;
    await engine.play();
    expect(engine.playing).toBe(true);
    clock.advance(2000);
    expect(engine.position()).toBeCloseTo(2, 5);

    engine.setSpeed(50);
    clock.advance(2000);
    expect(engine.position()).toBeCloseTo(3, 5);

    engine.emitBuffering(true);
    clock.advance(5000);
    expect(engine.position()).toBeCloseTo(3, 5);
    engine.emitBuffering(false);
    clock.advance(2000);
    expect(engine.position()).toBeCloseTo(4, 5);

    engine.setLoop({ a: 2, b: 6 });
    engine.emitWrapped();
    expect(engine.position()).toBeCloseTo(2, 5);

    engine.emitEnded();
    expect(engine.playing).toBe(false);
    expect(engine.position()).toBe(0);
    expect(events).toEqual(['change', 'change', 'change', 'wrapped', 'ended', 'change']);
  });
});
