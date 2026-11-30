import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';

// Real backend status for the shell (health + configuration). Refreshes every 30 seconds.
export function useServerStatus() {
  const [state, setState] = useState({ health: null, settings: null, online: null, authError: false, loading: true });
  const alive = useRef(true);
  const load = useCallback(async () => {
    let health = null;
    let online = false;
    try { health = (await api.health()).data; online = health.database === 'ok'; } catch { online = false; }
    let settings = null;
    let authError = false;
    if (online) {
      try { settings = (await api.settings()).data; } catch (err) { authError = err.code === 'unauthorized'; }
    }
    if (alive.current) setState({ health, settings, online, authError, loading: false });
  }, []);
  useEffect(() => {
    alive.current = true;
    load();
    const timer = setInterval(load, 30000);
    return () => { alive.current = false; clearInterval(timer); };
  }, [load]);
  return { ...state, reload: load };
}
