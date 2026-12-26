import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '../..');
const python = process.env.STEMAPP_PYTHON ?? path.join(repo, '.venv/Scripts/python.exe');
const CODE = 'e2e-code';
const KEY = 'e2e-worker-key';
const APP_KEY = 'e2e-app-key';
const PC: BrowserContextOptions = { viewport: { width: 1500, height: 930 } };
const PHONE: BrowserContextOptions = { viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true };

let folder: string;
let port: number;
let appPort: number;
let nas: ChildProcess;
let worker: ChildProcess | null = null;
const home = () => `http://localhost:${port}`;

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

function run(script: string, ...args: string[]) {
  const env = { ...process.env, PYTHONPATH: path.join(repo, 'server') };
  return spawn(python, [`server/tests/${script}`, ...args], { cwd: repo, stdio: 'inherit', env });
}

async function startNas() {
  nas = run('run_nas.py', path.join(folder, 'nas'), String(port), CODE, KEY, String(appPort), APP_KEY);
  await expect.poll(() => fetch(`${home()}/api/health`).then((r) => r.status, () => 0), { timeout: 20_000 }).toBe(200);
}

const startWorker = () => (worker = run('run_worker.py', home(), path.join(folder, 'work'), KEY));

async function end(child: ChildProcess) {
  const gone = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await gone;
}

test.beforeEach(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'stemapp-'));
  [port, appPort] = [await freePort(), await freePort()];
  await startNas();
});

test.afterEach(async ({ browser }) => {
  // A page left playing would report the stopped server as a problem of the next test.
  await Promise.all(browser.contexts().map((context) => context.close()));
  if (worker) await end(worker);
  worker = null;
  await end(nas);
  // Windows lets go of files and folders a moment after a program ends.
  await expect.poll(() => {
    try {
      rmSync(folder, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  }).toBe(true);
});

/** A quiet stereo WAV of the given length. */
function wav(seconds: number): Buffer {
  const frames = seconds * 44100;
  const out = Buffer.alloc(44 + frames * 4);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + frames * 4, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(2, 22);
  out.writeUInt32LE(44100, 24);
  out.writeUInt32LE(176400, 28);
  out.writeUInt16LE(4, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) out.writeInt16LE(Math.round(3000 * Math.sin(i / 20)), 44 + i * 4);
  return out;
}

async function add(page: Page, name: string, seconds = 20) {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'audio/wav', buffer: wav(seconds) });
}

const songRow = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title });
const openSong = (page: Page, title: string) => songRow(page, title).getByRole('button', { name: new RegExp(`^${title}`) }).click();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const ready = (page: Page, title: string) => expect(songRow(page, title).getByText('Ready')).toBeVisible({ timeout: 30_000 });
const clock = async (page: Page) => {
  const text = await page.getByText(/^\d+:\d\d \/ \d+:\d\d$/).innerText();
  const [minutes, seconds] = text.split(' / ')[0].split(':').map(Number);
  return minutes * 60 + seconds;
};

const problems: string[] = [];
async function newPage(browser: Browser, options: BrowserContextOptions) {
  const page = await (await browser.newContext(options)).newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    // The browser itself reports every 401; the tests that cause them check what is shown.
    if (m.type() === 'error' && !m.text().includes('401')) problems.push(m.text());
  });
  return page;
}
test.beforeEach(() => void (problems.length = 0));

async function owner(browser: Browser, options = PC) {
  const page = await newPage(browser, options);
  await page.goto(home());
  await page.getByLabel('Setup code').fill(CODE);
  await page.getByLabel('Name').fill('Olive');
  await page.getByLabel('Password').fill('correct horse');
  await button(page, 'Create owner account').click();
  await expect(page.getByText('Add a song to get started.')).toBeVisible();
  return page;
}

/** The owner on another device. */
async function another(browser: Browser, options = PHONE) {
  const page = await newPage(browser, options);
  await page.goto(home());
  await page.getByLabel('Name').fill('Olive');
  await page.getByLabel('Password').fill('correct horse');
  await button(page, 'Sign in').click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  return page;
}

/** Nothing scrolls sideways, and everything is big enough for a finger. */
async function fitsFingers(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const small = await page.locator('button:visible, input:visible').evaluateAll((all) =>
    all.filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.getAttribute('aria-label') ?? e.textContent));
  expect(small).toEqual([]);
}

async function choose(page: Page, from: number, to: number) {
  const lane = (await page.getByLabel('vocals waveform').boundingBox())!;
  await page.mouse.move(lane.x + lane.width * from, lane.y + 20);
  await page.mouse.down();
  await page.mouse.move(lane.x + lane.width * to, lane.y + 20, { steps: 5 });
  await page.mouse.up();
}

test('a song is as you left it on your other device, also after the NAS restarts', async ({ browser }) => {
  const page = await owner(browser);
  await add(page, 'The Testers - First Song.wav');
  await expect(songRow(page, 'First Song').getByText('Waiting for the PC')).toBeVisible();
  startWorker();
  await ready(page, 'First Song');
  const phone = await another(browser);
  await fitsFingers(phone);

  await openSong(page, 'First Song');
  await button(page, 'Mute drums').click();
  await choose(page, 0.2, 0.4);
  await expect(page.getByLabel('Start', { exact: true })).toHaveValue('0:04.00');
  await expect(page.getByLabel('End', { exact: true })).toHaveValue('0:08.00');
  await expect(page.getByText('120 BPM')).toBeVisible();
  await page.getByLabel('Speed').fill('70');
  await expect(page.getByText('84 BPM')).toBeVisible();
  // Choosing the range has already started it.
  await expect.poll(() => clock(page)).toBeGreaterThanOrEqual(6);
  // 4 s of music at 70% takes 5.7 s, so within 8 s it must have gone round.
  await expect.poll(() => clock(page), { timeout: 8000 }).toBeLessThanOrEqual(4);

  await button(page, 'Play or pause').click();

  await button(page, 'Half').click();
  await expect(page.getByText('42 BPM')).toBeVisible();
  await expect(page.getByText('8 beats', { exact: true })).toBeVisible();
  await button(page, 'Even out').click();
  await expect(page.getByText('84 BPM')).toBeVisible();
  await button(page, 'Undo (Ctrl+Z)').click();
  await page.waitForTimeout(800);

  await openSong(phone, 'First Song');
  await expect(button(phone, 'Mute drums')).toHaveAttribute('aria-pressed', 'true');
  await expect(phone.getByLabel('Speed')).toHaveValue('70');
  await fitsFingers(phone);
  await phone.getByLabel('Speed').fill('50');
  await button(phone, 'Mute bass').tap();
  const start = await clock(phone);
  await button(phone, 'Play or pause').tap();
  // At half speed this takes four seconds, plus loading.
  await expect.poll(() => clock(phone), { timeout: 12_000 }).not.toBe(start);
  await phone.waitForTimeout(800);

  await end(worker!);
  worker = null;
  await end(nas);
  await startNas();

  // Still signed in on both, and everything is as it was left, with the PC off.
  for (const device of [page, phone]) {
    await device.goto(home());
    await openSong(device, 'First Song');
    await expect(button(device, 'Mute drums')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(device, 'Mute bass')).toHaveAttribute('aria-pressed', 'true');
    await expect(device.getByLabel('Speed')).toHaveValue('50');
  }

  const stranger = await newPage(browser, PC);
  await stranger.goto(`${home()}/#/join/made-up`);
  await expect(stranger.getByText('This link has expired or was already used. Ask for a new one.')).toBeVisible();
  expect(problems.filter((p) => !p.includes('404'))).toEqual([]);
});

test('opening a song again loads its audio from the device, until signing out', async ({ browser }) => {
  startWorker();
  const page = await owner(browser);
  await add(page, 'First.wav', 12);
  await ready(page, 'First');
  let pieces = 0;
  page.on('request', (r) => r.url().match(/\/(parts|small)\//) && pieces++);
  await openSong(page, 'First');
  await expect.poll(() => pieces).toBe(18);
  await page.waitForTimeout(1000);
  await page.goto(home());
  await openSong(page, 'First');
  await button(page, 'Play or pause').click();
  await expect.poll(() => clock(page)).toBeGreaterThanOrEqual(3);
  expect(pieces).toBe(18);
  await button(page, 'Back to library').click();
  await button(page, 'Olive').click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
  expect(problems).toEqual([]);
});

test('a sign-in that ends mid-song asks again without stopping the music or losing changes', async ({ browser }) => {
  startWorker();
  const page = await owner(browser);
  await add(page, 'First.wav', 30);
  await ready(page, 'First');
  await openSong(page, 'First');
  await button(page, 'Play or pause').click();
  await expect.poll(() => clock(page)).toBeGreaterThanOrEqual(1);
  await page.context().clearCookies();
  await page.getByLabel('Speed').fill('80');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const before = await clock(page);
  await expect.poll(() => clock(page)).toBeGreaterThan(before);
  await expect(page.getByLabel('Name')).toHaveValue('Olive');
  await page.getByLabel('Password').fill('correct horse');
  await button(page, 'Sign in').click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toHaveCount(0);
  await expect(button(page, 'Play or pause')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => {
    const songs = await (await page.request.get(`${home()}/api/songs`)).json();
    return (await (await page.request.get(`${home()}/api/songs/${songs.songs[0].id}`)).json()).state.speed;
  }).toBe(80);
  expect(problems).toEqual([]);
});

test('a song deleted on another device says so', async ({ browser }) => {
  startWorker();
  const page = await owner(browser);
  await add(page, 'First.wav', 30);
  await ready(page, 'First');
  const phone = await another(browser);
  await openSong(phone, 'First');
  await button(phone, 'Play or pause').tap();
  await expect.poll(() => clock(phone)).toBeGreaterThanOrEqual(1);

  await button(page, 'Delete First').click();
  await button(page, 'Delete').click();
  await expect(songRow(page, 'First')).toHaveCount(0);
  await expect(phone.getByRole('alert')).toHaveText('This song was deleted.', { timeout: 20_000 });
});

test('a code opens the app, and the owner sees what is done with it', async ({ browser }) => {
  startWorker();
  const page = await owner(browser, PHONE);
  const app = async (method: string, path: string, pass = '', body?: unknown) => {
    const headers: Record<string, string> = {
      'X-Stem-Key': APP_KEY,
      'X-Stem-Client': '203.0.113.9',
      'Content-Type': 'application/json',
    };
    if (pass) headers.Authorization = `Bearer ${pass}`;
    const init = { method, headers, body: body ? JSON.stringify(body) : undefined };
    const answer = await fetch(`http://127.0.0.1:${appPort}/app/v1${path}`, init);
    return { status: answer.status, body: answer.status === 200 ? await answer.json() : null };
  };

  await button(page, 'Olive').click();
  await page.getByRole('menuitem', { name: 'People' }).click();
  await page.getByLabel('Name').fill('Max');
  await button(page, 'Add person').click();
  const code = await page.getByLabel('Code').inputValue();
  await fitsFingers(page);

  const { pass } = (await app('POST', '/activate', '', { code, label: "Max's iPad" })).body;
  const { id } = (await app('POST', '/songs', pass, { link: 'https://youtu.be/aqz-KE-bpKQ' })).body;
  await expect.poll(async () => (await app('GET', `/songs/${id}`, pass)).body.status, { timeout: 30_000 }).toBe('ready');
  expect((await app('GET', `/songs/${id}`, pass)).body).toMatchObject({ title: 'The Song', artist: 'The Band', shift: 0 });
  expect((await app('POST', `/songs/${id}/used`, pass)).status).toBe(204);

  await page.reload();
  await page.getByRole('button', { name: /^Max\s*1 song · 1 play in 7 days, 1 in 30 · Last used today$/ }).click();
  await expect(page.getByRole('heading', { name: 'Max', exact: true })).toBeVisible();
  await expect(page.getByText("Max's iPad")).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'The Song · The Band' })).toContainText('1 play');
  await fitsFingers(page);

  await button(page, 'Switch off').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Switch off' }).click();
  await expect(button(page, 'Switch on')).toBeVisible();
  expect((await app('GET', '/me', pass)).status).toBe(401);

  await button(page, 'Back to people').click();
  await button(page, 'Split songs').click();
  await expect(page.getByRole('listitem').filter({ hasText: 'The Song' })).toContainText('Max');
  await fitsFingers(page);
  expect(problems).toEqual([]);
});

test('a file that is not music is refused in plain words and can be retried', async ({ browser }) => {
  startWorker();
  const page = await owner(browser);
  await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByRole('alert')).toHaveText('Use an MP3, WAV, FLAC, M4A, OGG or MP4 file.');
  await page.locator('input[type=file]').setInputFiles({ name: 'fake.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('hello') });
  await expect(songRow(page, 'fake').getByText("This file couldn't be read as audio.")).toBeVisible({ timeout: 20_000 });
  await expect(button(page, 'Try again')).toBeVisible();
});

test('a YouTube link becomes a song, by typing on a phone and by pasting on a PC', async ({ browser }) => {
  const page = await owner(browser);
  const phone = await another(browser);
  await button(phone, 'Add from YouTube').click();
  await fitsFingers(phone);
  await phone.getByLabel('YouTube link').fill('https://vimeo.com/1');
  await button(phone, 'Add this song').click();
  await expect(phone.getByRole('alert')).toHaveText("This isn't a link to a YouTube video.");
  await phone.getByLabel('YouTube link').fill('https://youtu.be/aqz-KE-bpKQ?si=x');
  await phone.getByLabel('YouTube link').press('Enter');
  await expect(songRow(phone, 'YouTube video').getByText('Waiting for the PC')).toBeVisible();
  await expect(phone.getByLabel('YouTube link')).toHaveCount(0);
  startWorker();
  await expect(songRow(phone, 'YouTube video').getByText('Downloading')).toBeVisible({ timeout: 20_000 });
  await ready(phone, 'The Song');
  await expect(songRow(phone, 'The Song').getByText('The Band')).toBeVisible();

  // Not through the real clipboard, which belongs to whoever is using this computer.
  const paste = (text: string) => page.evaluate((text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);
  await page.reload();
  await ready(page, 'The Song');
  await paste('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  await expect(page.getByRole('status')).toHaveText('"The Song" is already in your library.');
  await paste('https://www.youtube.com/watch?v=private0000');
  await expect(page.getByText('This video is private.')).toBeVisible({ timeout: 20_000 });
  await expect(button(page, 'Try again')).toBeVisible();

  await openSong(phone, 'The Song');
  await expect(phone.getByText('0:00 / 0:08')).toBeVisible();
});

const field = (page: Page, name: 'Start' | 'End' | 'Length') => page.getByLabel(name, { exact: true });
const playing = (page: Page) => button(page, 'Play or pause').getAttribute('aria-pressed');

test('a loop is set with the mouse, by ear and by typing, and undone', async ({ browser }) => {
  const page = await owner(browser);
  await add(page, 'Loops.wav');
  startWorker();
  await ready(page, 'Loops');
  await openSong(page, 'Loops');
  const layer = (await page.getByLabel('Loop and playhead').boundingBox())!;
  const x = (t: number) => layer.x + (layer.width * t) / 20;
  const y = layer.y + 100;
  const drag = async (from: number, to: number) => {
    await page.mouse.move(x(from), y);
    await page.mouse.down();
    await page.mouse.move(x(to), y, { steps: 6 });
    await page.mouse.up();
  };

  await drag(4.1, 9.1);
  await expect(field(page, 'Start')).toHaveValue('0:04.00');
  await expect(field(page, 'End')).toHaveValue('0:09.00');
  expect(await playing(page)).toBe('true');

  // Letting go of the end plays its last two seconds, then goes round.
  await drag(9, 14.1);
  await expect(field(page, 'End')).toHaveValue('0:14.00');
  await expect(page.getByText('Playing the last 2 seconds, then back to the start')).toBeVisible();
  await expect.poll(() => clock(page)).toBeGreaterThanOrEqual(12);
  await expect.poll(() => clock(page), { timeout: 6000 }).toBeLessThanOrEqual(5);

  await page.keyboard.press('Control+z');
  await expect(field(page, 'End')).toHaveValue('0:09.00');

  // By ear, with the song playing.
  await expect.poll(() => clock(page), { timeout: 8000 }).toBeGreaterThanOrEqual(6);
  await page.keyboard.press('i');
  await expect(field(page, 'Start')).toHaveValue(/0:0[67]\.[05]0/);
  await page.waitForTimeout(1200);
  await page.keyboard.press('o');
  await expect(field(page, 'End')).toHaveValue(/0:0[789]\.[05]0/);

  await page.keyboard.press('Space');
  expect(await playing(page)).toBe('false');
  await button(page, 'Snap to beats').click();
  await field(page, 'End').fill('0:12.37');
  await field(page, 'End').press('Enter');
  await field(page, 'Start').fill('5.37');
  await field(page, 'Start').press('Enter');
  await expect(page.getByText('Playing from the start')).toBeVisible();
  await page.keyboard.press('Space');
  expect(await playing(page)).toBe('false');
  // Leaving a field for the play button: the button must start the song, not stop it.
  await field(page, 'End').fill('0:12.40');
  await button(page, 'Play or pause').click();
  await page.waitForTimeout(300);
  expect(await playing(page)).toBe('true');
  await field(page, 'End').fill('0:12.37');
  await button(page, 'Play or pause').click();
  expect(await playing(page)).toBe('false');
  await page.waitForTimeout(800);
  await page.reload();
  await expect(field(page, 'Start')).toHaveValue('0:05.37');
  await expect(field(page, 'End')).toHaveValue('0:12.37');
  await expect(button(page, 'Snap to beats')).toHaveAttribute('aria-pressed', 'false');

  // The wheel zooms where it points and never scrolls the page.
  await page.mouse.move(x(5.37), y);
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await page.locator('.overlay .loop').boundingBox())!.width).toBeGreaterThan(layer.width * 0.5);
  expect(Math.abs((await page.locator('.overlay .loop').boundingBox())!.x - x(5.37))).toBeLessThan(4);
  expect(problems).toEqual([]);
});

test('a loop is adjusted with a finger, and a pinch leaves it alone', async ({ browser }) => {
  const page = await owner(browser, PHONE);
  await add(page, 'Fingers.wav');
  startWorker();
  await ready(page, 'Fingers');
  await openSong(page, 'Fingers');
  await fitsFingers(page);
  const layer = (await page.getByLabel('Loop and playhead').boundingBox())!;
  const x = (t: number) => layer.x + (layer.width * t) / 20;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...xs: number[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: xs.map((at, id) => ({ x: at, y: layer.y + 40, id })) });

  await touch('touchStart', x(4));
  for (const t of [5, 7, 10]) await touch('touchMove', x(t));
  await touch('touchEnd');
  await expect(field(page, 'Start')).toHaveValue('0:04.00');
  await expect(field(page, 'End')).toHaveValue('0:10.00');

  // A finger lands beside the end, not on it.
  await touch('touchStart', x(10) + 15);
  for (const t of [11, 13, 15]) await touch('touchMove', x(t) + 15);
  await touch('touchEnd');
  await expect(field(page, 'End')).toHaveValue('0:15.00');
  await expect(page.getByText('Playing the last 2 seconds, then back to the start')).toBeVisible();
  expect(await playing(page)).toBe('true');

  // Starts right on both ends of the loop.
  const width = async () => (await page.locator('.overlay .loop').boundingBox())!.width;
  const before = await width();
  await touch('touchStart', x(4), x(15));
  await touch('touchMove', x(3), x(16));
  await touch('touchMove', x(1), x(19));
  await touch('touchEnd');
  await expect.poll(width).toBeGreaterThan(before * 1.3);
  await expect(field(page, 'Start')).toHaveValue('0:04.00');
  await expect(field(page, 'End')).toHaveValue('0:15.00');
  expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);

  // Right after a pinch, Chrome now and then makes no click of a tap, on any page. Nobody is that quick.
  await page.waitForTimeout(500);
  await button(page, 'Undo (Ctrl+Z)').tap();
  await expect(field(page, 'End')).toHaveValue('0:10.00');
  expect(problems).toEqual([]);
});
