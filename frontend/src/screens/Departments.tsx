import { useState, type FormEvent } from 'react';
import { api, type Membership } from '../lib/api';
import type { OrgData } from './OrgView';
import { ErrorNotice, errorText } from './parts';

export default function Departments({ data, onChanged }: { membership: Membership; data: OrgData; onChanged: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const counts = new Map<string, number>();
  for (const t of data.tasks) if (t.departmentId) counts.set(t.departmentId, (counts.get(t.departmentId) ?? 0) + 1);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createDepartment(data.org.id, name.trim());
      setName('');
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page narrow">
      <h1 style={{ fontSize: 22 }}>部門</h1>
      <div className="card stack" style={{ gap: 0, padding: 0 }}>
        {data.departments.map((d, i) => (
          <div key={d.id} className="row" style={{ justifyContent: 'space-between', padding: '12px 16px', borderTop: i ? '1px solid var(--line)' : 0 }}>
            <span>{d.name}</span>
            <span className="hint">業務 {counts.get(d.id) ?? 0}件</span>
          </div>
        ))}
      </div>
      <form className="card stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="dept-name">部門を追加</label>
          <input id="dept-name" className="input" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="例:品質管理" />
        </div>
        <ErrorNotice message={error} />
        <button className="btn primary" disabled={busy || !name.trim()}>追加する</button>
      </form>
    </main>
  );
}
