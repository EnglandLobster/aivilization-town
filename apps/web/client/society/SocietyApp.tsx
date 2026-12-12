/**
 * `/ui/society` entry. The microscope owns its client and its stylesheet; the canonical town store
 * is neither read nor started here. The page is a single read-only view over an observation
 * document — live, replay or a locally chosen fixture.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { SocietyScreen } from './components/SocietyScreen';
import { createSocietyClient } from './store';
import { CivApp, isCivSocietyView } from './civ';
import './society.css';

export function SocietyApp() {
  // W5: `?civ=1` is the multi-town comparison, a separate read-only document.
  if (isCivSocietyView(window.location.search)) return <CivApp />;
  return <TownSocietyApp />;
}

function TownSocietyApp() {
  const [client] = useState(() => createSocietyClient());
  const snapshot = useSyncExternalStore(
    (listener) => client.subscribe(listener),
    () => client.getSnapshot(),
  );
  useEffect(() => {
    client.start();
    return () => client.stop();
  }, [client]);
  useEffect(() => {
    document.title = '社会显微镜 · Aivilization';
    // The token has been read into memory/session storage; keep it out of the address bar.
    const url = new URL(window.location.href);
    if (url.searchParams.has('token')) {
      url.searchParams.delete('token');
      window.history.replaceState(null, '', url);
    }
  }, []);
  return <SocietyScreen snapshot={snapshot} actions={client} />;
}
