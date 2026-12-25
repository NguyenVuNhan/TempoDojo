import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '../..');
const python = process.env.STEMAPP_PYTHON ?? path.join(repo, '.venv/Scripts/python.exe');
const CODE = 'e2e-code';
const KEY = 'e2e-worker-key';

let folder: string;
let port: number;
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
  nas = run('run_nas.py', path.join(folder, 'nas'), String(port), CODE, KEY);
  await expect
    .poll(() => fetch(`${home()}/api/health`).then((r) => r.status, () => 0), { timeout: 20_000 })
    .toBe(200);
}

const startWorker = () => (worker = run('run_worker.py', home(), path.join(folder, 'work'), KEY));

async function end(child: ChildProcess) {
  const gone = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await gone;
}

test.beforeEach(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'stemapp-video-'));
  port = await freePort();
  await startNas();
  startWorker();
});

test.afterEach(async () => {
  if (worker) await end(worker);
  worker = null;
  await end(nas);
  // Windows lets go of files and folders a moment after a program ends.
  await expect
    .poll(() => {
      try {
        rmSync(folder, { recursive: true, force: true });
        return true;
      } catch {
        return false;
      }
    })
    .toBe(true);
});

const songRow = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('import a YouTube video and use the video companion on phone and desktop', async ({ browser }) => {
  const problems: string[] = [];

  const phoneContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const phone = await phoneContext.newPage();
  phone.on('pageerror', (e) => problems.push(e.message));
  phone.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('401')) problems.push(m.text());
  });

  await phone.goto(home());
  await phone.getByLabel('Setup code').fill(CODE);
  await phone.getByLabel('Name').fill('Olive');
  await phone.getByLabel('Password').fill('correct horse');
  await button(phone, 'Create owner account').click();
  await expect(phone.getByText('Add a song to get started.')).toBeVisible();

  await button(phone, 'Add from YouTube').click();
  await phone.getByLabel('YouTube link').fill('https://youtu.be/dQw4w9WgXcQ');
  await button(phone, 'Add this song').click();

  await expect(songRow(phone, 'The Song').getByText('Ready')).toBeVisible({ timeout: 30_000 });
  await songRow(phone, 'The Song').getByRole('button', { name: /^The Song/ }).click();

  await button(phone, 'Mute drums').click();
  await expect(button(phone, 'Mute drums')).toHaveAttribute('aria-pressed', 'true');

  await button(phone, 'Open video fullscreen').click();
  const overlay = phone.getByRole('dialog', { name: 'Video player' });
  await expect(overlay).toBeVisible();
  const phoneVideo = overlay.locator('video');
  await expect(phoneVideo).toBeVisible();
  await expect(phoneVideo).toHaveAttribute('playsinline', '');
  expect(await phoneVideo.evaluate((el: HTMLVideoElement) => el.muted)).toBe(true);

  await expect(button(phone, 'Show controls')).toBeVisible();
  await button(phone, 'Show controls').click();
  await expect(button(phone, 'Exit fullscreen')).toBeVisible();
  await button(phone, 'Exit fullscreen').click();
  await expect(overlay).toHaveCount(0);

  await phoneContext.close();

  const pcContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pc = await pcContext.newPage();
  pc.on('pageerror', (e) => problems.push(e.message));
  pc.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('401')) problems.push(m.text());
  });

  await pc.goto(home());
  await pc.getByLabel('Name').fill('Olive');
  await pc.getByLabel('Password').fill('correct horse');
  await button(pc, 'Sign in').click();
  await expect(songRow(pc, 'The Song').getByText('Ready')).toBeVisible();
  await songRow(pc, 'The Song').getByRole('button', { name: /^The Song/ }).click();

  const previewVideo = pc.locator('.pc-transport video');
  await expect(previewVideo).toBeVisible();
  await expect(previewVideo).toHaveAttribute('playsinline', '');
  expect(await previewVideo.evaluate((el: HTMLVideoElement) => el.muted)).toBe(true);
  await expect(button(pc, 'Expand video')).toBeVisible();

  await button(pc, 'Expand video').click();
  const pcOverlay = pc.getByRole('dialog', { name: 'Video player' });
  await expect(pcOverlay).toBeVisible();
  await expect(previewVideo).toHaveCount(0);

  await pc.keyboard.press('Escape');
  await expect(pcOverlay).toHaveCount(0);
  await expect(previewVideo).toBeVisible();

  await pcContext.close();
  expect(problems).toEqual([]);
});
