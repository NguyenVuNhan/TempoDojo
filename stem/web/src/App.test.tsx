// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { Me } from './session';

const mocks = vi.hoisted(() => ({
  session: {} as Record<string, unknown>,
  clear: vi.fn(async () => {}),

}));
vi.mock('./session', () => ({ useSession: () => mocks.session }));
vi.mock('./audio/keep', () => ({ keptAudio: { clear: mocks.clear } }));
vi.mock('./screens/Library', () => ({ Library: ({ menu }: { menu: ReactNode }) => <div>Library{menu}</div> }));
vi.mock('./screens/People', () => ({
  People: ({ onOpen, onSplits }: { onOpen: (id: number) => void; onSplits: () => void }) => (
    <div>
      People screen
      <button onClick={() => onOpen(7)}>Open 7</button>
      <button onClick={onSplits}>Open splits</button>
    </div>
  ),
}));
vi.mock('./screens/Person', () => ({
  Person: ({ id, onBack }: { id: number; onBack: () => void }) => <button onClick={onBack}>Person {id}</button>,
}));
vi.mock('./screens/Splits', () => ({ Splits: ({ onBack }: { onBack: () => void }) => <button onClick={onBack}>Splits</button> }));
vi.mock('./screens/PlayerPc', () => ({
  PlayerPc: ({ id, person, attempt }: { id: string; person: string; attempt: number }) => (
    <button type="button">{`Player ${id} ${person} ${attempt}`}</button>
  ),
}));
vi.mock('./screens/SignIn', () => ({
  SignIn: ({ needsSetup, name, onDone }: { needsSetup: boolean; name?: string; onDone: (me: Me) => void }) => (
    <button type="button" onClick={() => onDone({ name: 'Max', owner: false })}>
      {`Sign in ${needsSetup} ${name ?? ''}`}
    </button>
  ),
}));
vi.mock('./screens/Join', () => ({
  Join: ({ secret, onDone }: { secret: string; onDone: (me: Me) => void }) => (
    <button type="button" onClick={() => onDone({ name: 'Max', owner: false })}>{`Join ${secret}`}</button>
  ),
}));

import { App } from './App';

const olive = { name: 'Olive', owner: true };
const signedIn = vi.fn();
const signOut = vi.fn(async () => {});
const session = (changes: Record<string, unknown>) => {
  mocks.session = { me: olive, loading: false, needsSetup: false, error: null, expired: false, signedIn, signOut, ...changes };
};

beforeEach(() => {
  vi.clearAllMocks();
  window.location.hash = '';
  session({});
});
afterEach(cleanup);

test('shows nothing while finding out who is signed in, then sign-in or set-up', () => {
  session({ me: null, loading: true });
  const { container, rerender } = render(<App />);
  expect(container.textContent).toBe('');
  session({ me: null });
  rerender(<App />);
  expect(screen.getByText('Sign in false')).toBeTruthy();
  session({ me: null, needsSetup: true });
  rerender(<App />);
  expect(screen.getByText('Sign in true')).toBeTruthy();
});

test('says so when the app cannot be reached', () => {
  session({ me: null, error: "Can't reach the app. Check your connection." });
  render(<App />);
  expect(screen.getByRole('alert').textContent).toBe("Can't reach the app. Check your connection.");
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
});

test('a join link opens even when someone else is signed in, then leads to the library', async () => {
  window.location.hash = '#/join/abc-_123';
  const { rerender } = render(<App />);
  await userEvent.click(screen.getByText('Join abc-_123'));
  expect(signedIn).toHaveBeenCalledWith({ name: 'Max', owner: false });
  rerender(<App />);
  expect(screen.getByText('Library')).toBeTruthy();
});

test('only the owner can open People', async () => {
  const { rerender } = render(<App />);
  await userEvent.click(screen.getByRole('button', { name: 'Olive' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'People' }));
  expect(screen.getByText('People screen')).toBeTruthy();
  session({ me: { name: 'Max', owner: false } });
  rerender(<App />);
  expect(screen.getByText('Library')).toBeTruthy();
});

test.each([
  ['#/people/7', 'Person 7'],
  ['#/splits', 'Splits'],
])('%s opens for the owner only, and leads back to People', async (hash, text) => {
  window.location.hash = hash;
  render(<App />);
  await userEvent.click(screen.getByText(text));
  expect(screen.getByText('People screen')).toBeTruthy();
  expect(window.location.hash).toBe('#/people');
  cleanup();
  window.location.hash = hash;
  session({ me: { name: 'Max', owner: false } });
  render(<App />);
  expect(screen.getByText('Library')).toBeTruthy();
});

test('People opens one person and the split songs', async () => {
  window.location.hash = '#/people';
  render(<App />);
  await userEvent.click(screen.getByText('Open 7'));
  expect(screen.getByText('Person 7')).toBeTruthy();
  expect(window.location.hash).toBe('#/people/7');
  cleanup();
  window.location.hash = '#/people';
  render(<App />);
  await userEvent.click(screen.getByText('Open splits'));
  expect(screen.getByText('Splits')).toBeTruthy();
});

test('an address of a person that makes no sense opens People', () => {
  window.location.hash = '#/people/x';
  render(<App />);
  expect(screen.getByText('People screen')).toBeTruthy();
});

test('signing out removes the audio kept on the device', async () => {
  render(<App />);
  await userEvent.click(screen.getByRole('button', { name: 'Olive' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
  expect(mocks.clear).toHaveBeenCalled();
  expect(signOut).toHaveBeenCalled();
});

test('says so when signing out fails', async () => {
  signOut.mockRejectedValueOnce(new Error("Can't reach the app. Check your connection."));
  render(<App />);
  await userEvent.click(screen.getByRole('button', { name: 'Olive' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
  expect(screen.getByRole('alert').textContent).toContain("You're still signed in. Can't reach the app.");
  await userEvent.click(screen.getByRole('button', { name: 'OK' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

test('turning a small iPad keeps the open player, and the library catches up', async () => {
  let narrow = false;
  let turned = () => {};
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === '(pointer: coarse)' || narrow;
    },
    addEventListener: (_: string, listener: () => void) => (turned = listener),
    removeEventListener: () => {},
  }));
  window.location.hash = '#/song/s1';
  render(<App />);
  const player = screen.getByText('Player s1 Olive 0');
  narrow = true;
  act(() => turned());
  expect(screen.getByText('Player s1 Olive 0')).toBe(player);
  vi.unstubAllGlobals();
});

test('an ended sign-in asks again over the open song, which stays where it is', async () => {
  window.location.hash = '#/song/s1';
  const { rerender } = render(<App />);
  const player = screen.getByText('Player s1 Olive 0');
  session({ expired: true });
  rerender(<App />);
  expect(screen.getByText('Player s1 Olive 0')).toBe(player);
  expect(player.closest('[inert]')).toBeTruthy();
  expect(mocks.clear).toHaveBeenCalled();
  await userEvent.click(screen.getByText('Sign in false Olive'));
  session({ me: { name: 'Max', owner: false } });
  await act(async () => rerender(<App />));
  expect(screen.getByText('Player s1 Max 1')).toBe(player);
});
