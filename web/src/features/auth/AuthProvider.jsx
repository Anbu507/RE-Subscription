import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setUnauthorizedHandler } from '../../lib/api.js';

const AuthContext = createContext(null);

/**
 * Session state for the whole app.
 *
 * The session itself lives in an HttpOnly cookie the browser cannot read, so the
 * only way to know who is signed in is to ask the server (`/auth/me`). A 401 from
 * any request clears this state, which the router turns into a redirect to login.
 */
export function AuthProvider({ children }) {
  const [state, setState] = useState({ status: 'loading', user: null, capabilities: {}, error: null });

  const loadSession = useCallback(async () => {
    try {
      const response = await api.get('/auth/me');
      setState({ status: 'authenticated', user: response.data.user, capabilities: response.data.capabilities, error: null });
    } catch (error) {
      if (error.status === 401) {
        setState({ status: 'anonymous', user: null, capabilities: {}, error: null });
      } else {
        setState({ status: 'error', user: null, capabilities: {}, error });
      }
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setState({ status: 'anonymous', user: null, capabilities: {}, error: null });
    });
    loadSession();
    return () => setUnauthorizedHandler(null);
  }, [loadSession]);

  const login = useCallback(async (email, password) => {
    const response = await api.post('/auth/login', { email, password });
    setState({
      status: 'authenticated',
      user: response.data.user,
      capabilities: response.data.capabilities,
      error: null,
    });
    return response.data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Even if the call fails, drop local state: the user asked to sign out.
    }
    setState({ status: 'anonymous', user: null, capabilities: {}, error: null });
  }, []);

  const value = useMemo(
    () => ({
      ...state,
      isAuthenticated: state.status === 'authenticated',
      login,
      logout,
      reload: loadSession,
      /** Capability check for rendering decisions only — the server is the authority. */
      can: (capability) => Boolean(state.capabilities?.[capability]),
    }),
    [state, login, logout, loadSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
