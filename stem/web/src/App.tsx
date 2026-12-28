import { useCallback, useEffect, useRef, useState } from 'react';
import { keptAudio } from './audio/keep';
import { createLibraryMemory } from './libraryMemory';
import { Join } from './screens/Join';
import { Library } from './screens/Library';
import { Menu } from './screens/Menu';
import { People } from './screens/People';
import { Person } from './screens/Person';
import { PlayerPc } from './screens/PlayerPc';
import { PlayerPhone } from './screens/PlayerPhone';
import { Sections } from './screens/Sections';
import { SignIn } from './screens/SignIn';
import { Splits } from './screens/Splits';
import { useSession, type Me } from './session';
import { createUploads } from './uploads';

// The second part catches a phone held sideways.
const PHONE_QUERY = '(max-width: 800px), (pointer: coarse) and (max-height: 500px)';

type Place =
  | { screen: 'library' | 'people' | 'splits' | 'sections' }
  | { screen: 'person'; id: number }
  | { screen: 'song'; id: string }
  | { screen: 'join'; secret: string };

function placeFrom(hash: string): Place {
  const [, screen, value] = /^#\/(song|join|people|splits|sections)(?:\/([^/?#]+))?$/.exec(hash) ?? [];
  if (screen === 'people' && value) return /^\d+$/.test(value) ? { screen: 'person', id: Number(value) } : { screen };
  if (screen === 'people' || screen === 'splits' || screen === 'sections') return { screen };
  if (screen === 'join' && value) return { screen, secret: value };
  if (screen === 'song' && value) {
    try {
      return { screen, id: decodeURIComponent(value) };
    } catch {
      return { screen: 'library' };
    }
  }
  return { screen: 'library' };
}

function isPhoneViewport(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;
}

export function App() {
  const session = useSession();
  const [place, setPlace] = useState<Place>(() => placeFrom(window.location.hash));
  const [isPhone, setIsPhone] = useState<boolean>(isPhoneViewport);
  /** Counts sign-ins, so whatever was waiting for one tries again. */
  const [attempt, setAttempt] = useState(0);
  const pushedRef = useRef(false);
  const placeRef = useRef(place);
  placeRef.current = place;
  const [notice, setNotice] = useState<string | null>(null);
  const [uploads] = useState(createUploads);
  const [libraryMemory] = useState(createLibraryMemory);

  useEffect(() => {
    const onHashChange = () => {
      const next = placeFrom(window.location.hash);
      if (next.screen === 'library') pushedRef.current = false;
      setPlace(next);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(PHONE_QUERY);
    const onChange = () => {
      // Turning a small iPad would otherwise swap the player and stop the music.
      const handheld = window.matchMedia('(pointer: coarse)').matches;
      if (!(handheld && placeRef.current.screen === 'song')) setIsPhone(query.matches);
    };
    onChange();
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // Whoever was signed in may no longer be welcome, so their audio goes too.
  useEffect(() => {
    if (session.expired) {
      uploads.clear();
      libraryMemory.clear();
      void keptAudio.clear();
    }
  }, [session.expired, uploads, libraryMemory]);

  useEffect(() => {
    if (!session.me) {
      uploads.clear();
      libraryMemory.clear();
    }
  }, [session.me, uploads, libraryMemory]);

  useEffect(() => () => {
    uploads.clear();
    libraryMemory.clear();
  }, [uploads, libraryMemory]);

  // Catches up with a turn that was ignored while a song was open.
  useEffect(() => setIsPhone(isPhoneViewport()), [place.screen]);

  const open = useCallback((hash: string) => {
    if (window.location.hash === hash) return;
    pushedRef.current = true;
    window.location.hash = hash;
    setPlace(placeFrom(hash));
  }, []);

  /** Back to where this was opened from, or to `parent` when it was opened by its address. */
  const goBack = useCallback((parent = '') => {
    if (pushedRef.current) {
      pushedRef.current = false;
      window.history.back();
    } else {
      window.location.hash = parent;
      setPlace(placeFrom(parent));
    }
  }, []);

  const signedIn = (me: Me) => {
    uploads.clear();
    libraryMemory.clear();
    session.signedIn(me);
    setAttempt((n) => n + 1);
    if (place.screen === 'join') setPlace({ screen: 'library' });
  };

  const signOut = () => {
    uploads.clear();
    libraryMemory.clear();
    void keptAudio.clear();
    setNotice(null);
    session.signOut().catch((error: Error) => setNotice(`You're still signed in. ${error.message}`));
  };

  if (place.screen === 'join') return <Join secret={place.secret} onDone={signedIn} />;
  if (session.loading) return null;
  const { me } = session;
  if (!me) {
    if (!session.error) return <SignIn needsSetup={session.needsSetup} onDone={signedIn} />;
    return (
      <main className="door">
        <div className="door-form">
          <p role="alert">{session.error}</p>
          <button type="button" className="primary" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      </main>
    );
  }

  const player = { person: me.name, attempt, onBack: () => goBack() };
  let screen = (
    <Library
      key={attempt}
      me={me}
      phone={isPhone}
      uploads={uploads}
      memory={libraryMemory}
      paused={session.expired}
      menu={<Menu me={me} onPeople={() => open('#/people')} onSignOut={signOut} />}
      onOpen={(id) => open(`#/song/${encodeURIComponent(id)}`)}
    />
  );
  if (place.screen === 'people' && me.owner) {
    screen = (
      <People
        key={attempt}
        onBack={() => goBack()}
        onOpen={(id) => open(`#/people/${id}`)}
        onSplits={() => open('#/splits')}
        onSections={() => open('#/sections')}
      />
    );
  }
  if (place.screen === 'person' && me.owner) screen = <Person key={attempt} id={place.id} onBack={() => goBack('#/people')} />;
  if (place.screen === 'splits' && me.owner) screen = <Splits key={attempt} onBack={() => goBack('#/people')} />;
  if (place.screen === 'sections' && me.owner) screen = <Sections key={attempt} onBack={() => goBack('#/people')} />;
  if (place.screen === 'song') {
    screen = isPhone ? <PlayerPhone id={place.id} {...player} /> : <PlayerPc id={place.id} {...player} />;
  }

  return (
    <>
      <div inert={session.expired}>{screen}</div>
      {notice && (
        <div role="alert" className="notice">
          {notice}
          <button type="button" onClick={() => setNotice(null)}>
            OK
          </button>
        </div>
      )}
      {session.expired && (
        <div className="door-over">
          <SignIn needsSetup={false} name={me.name} onDone={signedIn} />
        </div>
      )}
    </>
  );
}
