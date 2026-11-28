import { useState, type FormEvent } from 'react';
import { api, type Me } from '../lib/api';
import { ROLE_LABELS } from '../lib/labels';
import { Brand, ErrorNotice, Section, errorText } from './parts';

/** コンサルタントの最初の画面: 担当する顧客企業の一覧と、新しい顧客企業の作成 */
export default function ClientList({
  me,
  onOpen,
  onCreated,
  onLogout,
}: {
  me: Me;
  onOpen: (orgId: string) => void;
  onCreated: () => void;
  onLogout: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const org = await api.createOrg(name.trim());
      setName('');
      onOpen(org.id);
      onCreated();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <header className="topbar">
        <Brand sub={me.user.isConsultant ? 'コンサルタント' : undefined} />
        <div className="row">
          <span className="topbar-org">{me.user.email}</span>
          <button className="btn small" onClick={onLogout}>ログアウト</button>
        </div>
      </header>
      <main className="page narrow">
        <Section title="顧客企業">
          {me.memberships.length === 0 ? (
            <p className="empty card">まだ顧客企業がありません。下から作成してください。</p>
          ) : (
            <div className="stack">
              {me.memberships.map((m) => (
                <button key={m.orgId} className="task-card" onClick={() => onOpen(m.orgId)}>
                  <div style={{ flex: 1 }}>
                    <div className="name">{m.orgName}</div>
                    <div className="meta">{ROLE_LABELS[m.role]}として参加</div>
                  </div>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8a9096" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                </button>
              ))}
            </div>
          )}
        </Section>
        {me.user.isConsultant && (
          <form className="card stack" onSubmit={create}>
            <h2 style={{ fontSize: 16 }}>顧客企業を追加</h2>
            <p className="lead">部門(経理・総務・人事・営業・購買・在庫・物流・現場業務)は自動で作られます。あとから追加できます。</p>
            <div className="field">
              <label htmlFor="org-name">会社名</label>
              <input id="org-name" className="input" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <ErrorNotice message={error} />
            <button className="btn primary" disabled={busy || !name.trim()}>{busy ? '作成中…' : '作成する'}</button>
          </form>
        )}
      </main>
    </>
  );
}
