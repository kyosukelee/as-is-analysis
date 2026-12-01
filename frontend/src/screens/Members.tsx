import { useState, type FormEvent } from 'react';
import { api, type Membership, type Role } from '../lib/api';
import { ROLE_LABELS } from '../lib/labels';
import { DEMO } from '../lib/mode';
import type { OrgData } from './OrgView';
import { ErrorNotice, Section, errorText } from './parts';

/** メンバーの一覧と招待。コンサルは責任者と担当者を、責任者は担当者だけを招待できる */
export default function Members({ membership, data, onChanged }: { membership: Membership; data: OrgData; onChanged: () => void }) {
  const roles: Role[] = membership.role === 'consultant' ? ['staff', 'owner'] : ['staff'];
  const [form, setForm] = useState({ email: '', name: '', role: roles[0], departmentId: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invited, setInvited] = useState<{ name: string; email: string; url: string } | null>(null);
  const deptName = new Map(data.departments.map((d) => [d.id, d.name]));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.invite(data.org.id, {
        email: form.email.trim(),
        name: form.name.trim(),
        role: form.role,
        departmentId: form.departmentId || null,
      });
      setInvited({ name: res.member.name, email: res.member.email, url: res.loginUrl || window.location.origin });
      setForm({ email: '', name: '', role: roles[0], departmentId: '' });
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page">
      <Section title={`メンバー(${data.members.length}人)`}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>名前</th><th>メールアドレス</th><th>役割</th><th>部門</th></tr>
            </thead>
            <tbody>
              {data.members.map((m) => (
                <tr key={m.userId}>
                  <td>{m.name}</td>
                  <td>{m.email}</td>
                  <td>{ROLE_LABELS[m.role]}</td>
                  <td>{(m.departmentId && deptName.get(m.departmentId)) || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <form className="card stack" style={{ maxWidth: 560 }} onSubmit={submit}>
        <h2 style={{ fontSize: 16 }}>メンバーを招待</h2>
        <div className="field">
          <label htmlFor="inv-name">名前</label>
          <input id="inv-name" className="input" required maxLength={40} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="inv-email">メールアドレス</label>
          <input id="inv-email" className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </div>
        <div className="grid2">
          <div className="field">
            <label htmlFor="inv-role">役割</label>
            <select id="inv-role" className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              {roles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="inv-dept">部門</label>
            <select id="inv-dept" className="select" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
              <option value="">(未設定)</option>
              {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
        </div>
        <ErrorNotice message={error} />
        {invited && DEMO && (
          <div className="notice ok" role="status">
            {invited.name}さんを登録しました。本番では、本人がメールアドレスを入力すると、ログイン用のコードがメールで届きます(デモ版ではメールは送られません)。
          </div>
        )}
        {invited && !DEMO && (
          <div className="notice ok" role="status">
            {invited.name}さんを登録しました。次のURLをお伝えください。{invited.email} を入力すると、ログイン用のコードがメールで届きます。
            <div className="row" style={{ marginTop: 8 }}>
              <code style={{ wordBreak: 'break-all' }}>{invited.url}</code>
              <button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(invited.url)}>URLをコピー</button>
            </div>
          </div>
        )}
        <button className="btn primary" disabled={busy}>{busy ? '登録中…' : '招待する'}</button>
      </form>
    </main>
  );
}
