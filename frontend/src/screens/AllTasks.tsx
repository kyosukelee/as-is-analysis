import { useMemo, useState } from 'react';
import type { Task } from '../lib/api';
import { formatMinutes, freqLabel, painLabel } from '../lib/labels';
import type { OrgData } from './OrgView';

/** コンサル・責任者向け: 全部門の業務一覧 */
export default function AllTasks({ data, onEdit, onAdd }: { data: OrgData; onEdit: (t: Task) => void; onAdd: () => void }) {
  const [dept, setDept] = useState('');
  const deptName = useMemo(() => new Map(data.departments.map((d) => [d.id, d.name])), [data.departments]);
  const memberName = useMemo(() => new Map(data.members.map((m) => [m.userId, m.name])), [data.members]);

  const rows = data.tasks.filter((t) => !dept || t.departmentId === dept);
  const total = rows.filter((t) => t.status === 'confirmed').reduce((s, t) => s + t.monthlyMinutes, 0);
  const drafts = rows.filter((t) => t.status === 'draft').length;

  return (
    <main className="page">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div className="stack" style={{ gap: 4 }}>
          <h1 style={{ fontSize: 22 }}>業務一覧</h1>
          <p className="lead">
            {rows.length}件 · 確定した業務の手間は月 約{formatMinutes(total)}
            {drafts > 0 && ` · 下書き${drafts}件`}
          </p>
        </div>
        <div className="row">
          <label className="visually-hidden" htmlFor="dept-filter">部門で絞り込む</label>
          <select id="dept-filter" className="select" value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">すべての部門</option>
            {data.departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <button className="btn primary" onClick={onAdd}>業務を追加</button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="empty card">まだ業務がありません。担当者を招待すると、担当者が自分のスマホから入力できます。</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>業務</th>
                <th>部門</th>
                <th>担当者</th>
                <th>頻度・1回の時間</th>
                <th>月の手間</th>
                <th>困っていること</th>
                <th>状態</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td><button className="link-btn" onClick={() => onEdit(t)}>{t.name}</button></td>
                  <td>{(t.departmentId && deptName.get(t.departmentId)) || '—'}</td>
                  <td>{(t.assigneeId && memberName.get(t.assigneeId)) || '—'}</td>
                  <td>{freqLabel(t.frequency)} · {formatMinutes(t.minutesPerTime)}</td>
                  <td style={{ fontWeight: 700 }}>{formatMinutes(t.monthlyMinutes)}</td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      {t.painTags.map((p) => <span key={p} className="tag">{painLabel(p)}</span>)}
                    </div>
                  </td>
                  <td>
                    {t.status === 'draft' ? (
                      <span className="badge">{t.source === 'ai' ? 'AI下書き' : '下書き'}</span>
                    ) : (
                      <span className="badge accent">確定</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
