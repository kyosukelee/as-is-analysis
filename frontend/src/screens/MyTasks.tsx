import { useState } from 'react';
import { api, type Me, type Membership, type Task } from '../lib/api';
import { formatMinutes, freqLabel, painLabel } from '../lib/labels';
import type { OrgData } from './OrgView';
import { ErrorNotice, errorText } from './parts';

/** 担当者のスマホ画面: 自分の業務の一覧(画面イメージ「わたしの業務」) */
export default function MyTasks({
  me,
  data,
  onEdit,
  onAdd,
  onReload,
}: {
  me: Me;
  membership: Membership;
  data: OrgData;
  onEdit: (t: Task) => void;
  onAdd: () => void;
  onReload: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const mine = data.tasks.filter((t) => t.assigneeId === me.user.id);
  const aiDrafts = mine.filter((t) => t.source === 'ai' && t.status === 'draft');
  const others = mine.filter((t) => !(t.source === 'ai' && t.status === 'draft'));
  const confirmedMinutes = others.filter((t) => t.status === 'confirmed').reduce((s, t) => s + t.monthlyMinutes, 0);

  const confirm = async (t: Task) => {
    setBusyId(t.id);
    setError(null);
    try {
      await api.updateTask(data.org.id, t.id, { status: 'confirmed' });
      onReload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <main className="page narrow">
        <div className="grid2">
          <div className="card stat">
            <div className="stat-label">入力した業務</div>
            <div className="stat-value">{others.length}<span style={{ fontSize: 14, fontWeight: 500 }}> 件</span></div>
          </div>
          <div className="card stat accent">
            <div className="stat-label">手間の合計</div>
            <div className="stat-value">月 約{formatMinutes(confirmedMinutes)}</div>
          </div>
        </div>
        <ErrorNotice message={error} />

        {aiDrafts.length > 0 && (
          <section className="stack" aria-labelledby="ai-title">
            <h2 id="ai-title" style={{ fontSize: 15 }}>AIの下書きを確認してください</h2>
            <p className="lead" style={{ fontSize: 12 }}>
              面談メモから、あなたの業務らしきものを見つけました。合っていれば「このままでOK」、違っていれば「直す」を押してください。
            </p>
            {aiDrafts.map((t) => (
              <div key={t.id} className="card draft-card stack">
                <div>
                  <div style={{ fontWeight: 700 }}>{t.name}</div>
                  <div className="meta" style={{ fontSize: 12, color: 'var(--sub)' }}>
                    {freqLabel(t.frequency)} · 1回{formatMinutes(t.minutesPerTime)}
                    {t.estimatedFields.length > 0 && '(推定)'}
                  </div>
                </div>
                <div className="row">
                  <button className="btn primary" style={{ flex: 1 }} disabled={busyId === t.id} onClick={() => confirm(t)}>
                    このままでOK
                  </button>
                  <button className="btn" style={{ flex: 1 }} onClick={() => onEdit(t)}>直す</button>
                </div>
              </div>
            ))}
          </section>
        )}

        <section className="stack" aria-labelledby="list-title">
          <h2 id="list-title" style={{ fontSize: 15 }}>入力した業務</h2>
          {others.length === 0 && (
            <p className="empty card">まだ業務がありません。下の「業務を追加」から、ふだんの仕事を1つずつ入れてください。</p>
          )}
          {others.map((t) => (
            <button key={t.id} className="task-card" onClick={() => onEdit(t)}>
              <div style={{ flex: 1, minWidth: 0 }} className="stack">
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <span className="name">{t.name}</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent-ink)' }}>月{formatMinutes(t.monthlyMinutes)}</span>
                </div>
                <div className="meta">
                  {freqLabel(t.frequency)} · 1回{formatMinutes(t.minutesPerTime)}
                </div>
                {(t.painTags.length > 0 || t.status === 'draft') && (
                  <div className="row" style={{ gap: 6 }}>
                    {t.status === 'draft' && <span className="badge">下書き</span>}
                    {t.painTags.map((p) => (
                      <span key={p} className="tag">{painLabel(p)}</span>
                    ))}
                  </div>
                )}
              </div>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8a9096" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </button>
          ))}
        </section>
      </main>
      <div className="bottom-bar">
        <div className="inner">
          <button className="btn primary" onClick={onAdd}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            業務を追加
          </button>
        </div>
      </div>
    </>
  );
}
