import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setCsrfToken } from '../services/api.js';

// Who is using the app?  status: loading | none (single-user mode) | anonymous | authenticated | error
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ status: 'loading', mode: null, user: null, app: null, error: null });

  const refresh = useCallback(async () => {
    try {
      const { data } = await api.session();
      setCsrfToken(data.csrfToken);
      setState({ status: data.mode === 'github' ? (data.authenticated ? 'authenticated' : 'anonymous') : 'none', mode: data.mode, user: data.user, app: data.app, error: null });
    } catch (error) {
      setState((s) => ({ ...s, status: 'error', error }));
    }
  }, []);

  useEffect(() => {
    refresh();
    // Any API call answered with "unauthorized" means the session ended: send the person back to sign in.
    const onUnauthorized = () => setState((s) => (s.mode === 'github' ? { ...s, status: 'anonymous', user: null } : s));
    globalThis.addEventListener('prr:unauthorized', onUnauthorized);
    return () => globalThis.removeEventListener('prr:unauthorized', onUnauthorized);
  }, [refresh]);

  const logout = useCallback(async () => {
    try { await api.logout(); } finally { setCsrfToken(''); await refresh(); }
  }, [refresh]);

  const value = useMemo(() => ({ ...state, refresh, logout }), [state, refresh, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
