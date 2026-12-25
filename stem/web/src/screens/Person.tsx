import { useEffect, useState } from 'react';
import { accounts, type Device, type PersonDetail, type PersonSong } from '../accounts';
import { IconButton } from '../Icon';
import { dayOf, playsOf } from '../words';
import { CodePanel } from './CodePanel';
import { Confirm } from './Confirm';
import { aboutPerson } from './People';

const STATUS_WORDS: Record<Exclude<PersonSong['status'], 'ready'>, string> = {
  waiting: 'Waiting',
  downloading: 'Downloading',
  splitting: 'Splitting',
  failed: 'Failed',
  gone: 'Deleted',
};

type Asking = { kind: 'code' } | { kind: 'off' } | { kind: 'person' } | { kind: 'device'; device: Device };

const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

function aboutSong(song: PersonSong): string {
  const parts = [`Added ${dayOf(song.added)}`];
  if (song.status !== 'ready') parts.push(STATUS_WORDS[song.status]);
  parts.push(playsOf(song.plays));
  if (song.lastPlayed !== null) parts.push(`Last played ${dayOf(song.lastPlayed)}`);
  return parts.join(' · ');
}

export function Person({ id, onBack }: { id: number; onBack: () => void }) {
  const [detail, setDetail] = useState<PersonDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let gone = false;
    setDetail(null);
    setError(null);
    setCode(null);
    setAsking(null);
    setBusy(false);
    accounts.person(id).then(
      (loaded) => !gone && setDetail(loaded),
      (err: unknown) => !gone && setError(messageOf(err, 'Could not load person.')),
    );
    return () => {
      gone = true;
    };
  }, [id]);

  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setAsking(null);
    } catch (err: unknown) {
      setAsking(null);
      setError(messageOf(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const makeCode = () =>
    run(async () => {
      const { code: made } = await accounts.newCode(id);
      setCode(made);
      setDetail(
        (before) =>
          before && {
            ...before,
            person: { ...before.person, hasCode: true, devices: 0 },
            devices: [],
          },
      );
    }, 'Could not make code.');

  const setOff = (off: boolean) =>
    run(async () => {
      const person = await accounts.switchOff(id, off);
      setDetail((before) => before && { ...before, person });
    }, off ? 'Could not switch off.' : 'Could not switch on.');

  const removeDevice = (device: Device) =>
    run(async () => {
      await accounts.removeDevice(id, device.id);
      setDetail(
        (before) =>
          before && {
            ...before,
            person: { ...before.person, devices: Math.max(0, before.person.devices - 1) },
            devices: before.devices.filter((item) => item.id !== device.id),
          },
      );
    }, 'Could not remove device.');

  const removePerson = () =>
    run(async () => {
      await accounts.removePerson(id);
      onBack();
    }, 'Could not remove person.');

  const person = detail?.person ?? null;

  const dialog =
    asking && person
      ? asking.kind === 'code'
        ? {
            message: `Make a new code for ${person.name}? This signs out all their devices.`,
            action: 'Make code',
            onConfirm: () => void makeCode(),
          }
        : asking.kind === 'off'
          ? {
              message: `Switch off ${person.name}? Their devices stop working until you switch them on again.`,
              action: 'Switch off',
              onConfirm: () => void setOff(true),
            }
          : asking.kind === 'person'
            ? {
                message:
                  `Remove ${person.name}? Their code stops working and their list is deleted. ` +
                  'Songs that were split stay.',
                action: 'Remove',
                onConfirm: () => void removePerson(),
              }
            : {
                message: `Remove ${asking.device.label}? It needs the code again to come back.`,
                action: 'Remove',
                onConfirm: () => void removeDevice(asking.device),
              }
      : null;

  return (
    <main className="people">
      <header className="people-header">
        <IconButton icon="back" label="Back to people" onClick={onBack} />
        <h1>{person ? person.name : 'Person'}</h1>
      </header>

      {error && <div role="alert">{error}</div>}

      {detail && person && (
        <>
          <p className="person-about">{aboutPerson(person)}</p>

          <div className="people-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => (person.hasCode ? setAsking({ kind: 'code' }) : void makeCode())}
            >
              New code
            </button>
            {!person.owner && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => (person.off ? void setOff(false) : setAsking({ kind: 'off' }))}
                >
                  {person.off ? 'Switch on' : 'Switch off'}
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => setAsking({ kind: 'person' })}
                >
                  Remove person
                </button>
              </>
            )}
          </div>

          {code && <CodePanel name={person.name} code={code} />}

          <h2>Devices</h2>
          {detail.devices.length === 0 ? (
            <p className="people-empty">No devices yet.</p>
          ) : (
            <ul className="people-list">
              {detail.devices.map((device) => (
                <li key={device.id} className="people-row">
                  <div>
                    <p>{device.label}</p>
                    <p>{`Added ${dayOf(device.made)} · Last used ${dayOf(device.lastUsed)}`}</p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Remove ${device.label}`}
                    onClick={() => setAsking({ kind: 'device', device })}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}

          <h2>Songs</h2>
          {detail.songs.length === 0 ? (
            <p className="people-empty">No songs yet.</p>
          ) : (
            <ul className="people-list">
              {detail.songs.map((song) => (
                // Two videos of one recording are the same split.
                <li key={`${song.id} ${song.added}`} className="people-row">
                  <div>
                    <p>
                      {song.title}
                      {song.artist ? ` · ${song.artist}` : ''}
                    </p>
                    <p>{aboutSong(song)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {dialog && (
        <Confirm
          message={dialog.message}
          action={dialog.action}
          busy={busy}
          onConfirm={dialog.onConfirm}
          onCancel={() => setAsking(null)}
        />
      )}
    </main>
  );
}
