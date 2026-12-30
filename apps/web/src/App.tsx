import { createContext, useContext, useEffect, useState, type ReactElement } from 'react';
import { get, post } from './api';
import { useRoute, href, go } from './router';
import { Login, Register, Forgot, Reset, VerifyEmail, VerifyBanner } from './pages/auth';
import { ClanList } from './pages/clans';
import { ClanShell } from './pages/clan';
import { Invite } from './pages/invite';
import { Account } from './pages/account';
import { OfflineList, OfflineView, offline } from './pages/offline';

export interface Me { id: string; email: string; displayName: string; emailVerified: boolean; mfaEnabled: boolean }
const MeCtx = createContext<{ me: Me | null; refresh: () => Promise<void> }>({ me: null, refresh: async () => undefined });
export const useMe = () => useContext(MeCtx);

export function App() {
  const route = useRoute();
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const refresh = async () => { try { setMe(await get<Me>('/me')); } catch { setMe(null); } };
  useEffect(() => { void refresh(); }, []);
  // When online and signed in, drop offline snapshots the server no longer authorises.
  useEffect(() => { if (me) void offline.revalidate().catch(() => undefined); }, [me]);

  const [first, second] = route;
  // The offline viewer works without network or sign-in.
  if (first === 'offline') return second ? <OfflineView leaseId={second} /> : <OfflineList />;
  if (me === undefined) return <main><p>Đang tải…</p></main>;

  // Public routes
  let page: ReactElement;
  if (first === 'invite' && second) page = <Invite token={second} />;
  else if (first === 'reset' && second) page = <Reset token={second} />;
  else if (first === 'verify' && second) page = <VerifyEmail token={second} onDone={refresh} />;
  else if (!me) page = first === 'register' ? <Register /> : first === 'forgot' ? <Forgot /> : <Login />;
  else if (first === 'account') page = <Account />;
  else if (first === 'clans' && second) page = <ClanShell clanId={second} rest={route.slice(2)} />;
  else page = <ClanList />;

  return (
    <MeCtx.Provider value={{ me, refresh }}>
      <header className="app-header">
        <a href={href('/')}>🏮 Gia Phả</a>
        <span className="spacer" />
        {me && <a href={href('/account')} style={{ fontSize: '1rem' }}>{me.displayName}</a>}
        {me && <button onClick={async () => { await offline.clearAll(); await post('/auth/logout').catch(() => undefined); setMe(null); go('/'); }}>Đăng xuất</button>}
      </header>
      {me && !me.emailVerified && first !== 'verify' && <VerifyBanner />}
      {page}
    </MeCtx.Provider>
  );
}
