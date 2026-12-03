import React, { useContext, useEffect, useState } from 'react';
import { fetchCurrentUser, setReadOnlySession } from './api';

const SessionContext = React.createContext({ user: null, readOnly: false });

export function SessionProvider({ children }) {
  const [state, setState] = useState({ user: null, ready: false });

  useEffect(() => {
    let alive = true;
    fetchCurrentUser()
      .then((res) => {
        if (alive) setState({ user: res.data || null, ready: true });
      })
      .catch(() => {
        if (alive) setState({ user: null, ready: true });
      });
    return () => { alive = false; };
  }, []);

  if (!state.ready) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', minHeight: 240, color: '#57534e' }}>
        <div className="spinner spinner-dark" style={{ width: 28, height: 28, borderWidth: 3, display: 'inline-block', marginRight: 10 }} />
        Loading…
      </div>
    );
  }

  const readOnly = state.user?.role === 'readonly';
  setReadOnlySession(readOnly);

  return (
    <SessionContext.Provider value={{ user: state.user, readOnly }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  return useContext(SessionContext);
}
