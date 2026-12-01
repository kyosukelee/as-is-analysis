import { useCallback, useEffect, useState } from 'react';
import { api, type Me, type Membership } from './lib/api';
import { initAuth, isSignedIn, signOut, type AppConfig } from './lib/auth';
import { demoSignedIn, demoSignOut } from './lib/demoApi';
import { DEMO } from './lib/mode';
import DemoLogin from './screens/DemoLogin';
import { storage } from './lib/storage';
import Login from './screens/Login';
import ClientList from './screens/ClientList';
import OrgView from './screens/OrgView';
import { Brand } from './screens/parts';

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'signedOut' }
  | { kind: 'ready'; me: Me };

const ORG_KEY = 'gyomu.currentOrg';

export default function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [orgId, setOrgId] = useState<string | null>(() => storage.get(ORG_KEY));

  const loadMe = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const me = await api.me();
      setState({ kind: 'ready', me });
    } catch {
      if (DEMO || !isSignedIn()) setState({ kind: 'signedOut' });
      else setState({ kind: 'error', message: '情報を読み込めませんでした。時間をおいて再読み込みしてください。' });
    }
  }, []);

  useEffect(() => {
    if (DEMO) {
      // デモ版は Cognito を使わず、画面で立場を選んで入る
      if (demoSignedIn()) loadMe();
      else setState({ kind: 'signedOut' });
      return;
    }
    fetch('/config.json')
      .then((res) => {
        if (!res.ok) throw new Error();
        return res.json() as Promise<AppConfig>;
      })
      .then((cfg) => {
        initAuth(cfg);
        if (isSignedIn()) loadMe();
        else setState({ kind: 'signedOut' });
      })
      .catch(() => setState({ kind: 'error', message: '設定ファイル(config.json)を読み込めませんでした。' }));
  }, [loadMe]);

  const chooseOrg = (id: string | null) => {
    setOrgId(id);
    if (id) storage.set(ORG_KEY, id);
    else storage.remove(ORG_KEY);
  };

  const logout = () => {
    if (DEMO) demoSignOut();
    else signOut();
    chooseOrg(null);
    setState({ kind: 'signedOut' });
  };

  if (state.kind === 'loading') return <div className="center" aria-busy="true">読み込み中…</div>;
  if (state.kind === 'error') return <div className="center"><p className="notice error">{state.message}</p></div>;
  if (state.kind === 'signedOut') return DEMO ? <DemoLogin onSignedIn={loadMe} /> : <Login onSignedIn={loadMe} />;

  const { me } = state;
  const membership: Membership | undefined = me.memberships.find((m) => m.orgId === orgId);

  if (membership) {
    const canGoBack = me.user.isConsultant || me.memberships.length > 1;
    return (
      <OrgView
        key={membership.orgId}
        me={me}
        membership={membership}
        onBack={canGoBack ? () => chooseOrg(null) : undefined}
        onLogout={logout}
      />
    );
  }

  // 1社だけに所属している担当者・責任者は、その会社をそのまま開く
  if (!me.user.isConsultant && me.memberships.length === 1) {
    const only = me.memberships[0];
    return <OrgView key={only.orgId} me={me} membership={only} onLogout={logout} />;
  }

  if (!me.user.isConsultant && me.memberships.length === 0) {
    return (
      <>
        <header className="topbar"><Brand /><button className="btn small" onClick={logout}>ログアウト</button></header>
        <main className="page narrow"><p className="empty">まだどの会社にも登録されていません。招待した方にご確認ください。</p></main>
      </>
    );
  }

  return <ClientList me={me} onOpen={chooseOrg} onCreated={loadMe} onLogout={logout} />;
}
