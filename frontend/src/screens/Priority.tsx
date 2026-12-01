import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { api, type AiStatus, type AssessSuggestion, type CandidateRow, type Decision, type Role } from '../lib/api';
import { ROLE_LABELS } from '../lib/labels';
import {
  DECISIONS,
  DIFFICULTY_GUIDE,
  ZONES,
  assess,
  decisionLabel,
  difficultyLabel,
  formatPayback,
  hours,
  ranked,
  yen,
  type Assessed,
  type Zone,
} from '../lib/priority';
import AssessForm from './AssessForm';
import type { OrgData } from './OrgView';
import { ErrorNotice, Section, errorText } from './parts';

const ZONE_STYLE: Record<Zone, { bg: string; ink: string }> = {
  now: { bg: 'var(--accent-tint)', ink: 'var(--accent-ink)' },
  plan: { bg: 'var(--info-tint)', ink: 'var(--info-ink)' },
  side: { bg: '#fafaf8', ink: 'var(--sub)' },
  skip: { bg: '#efefeb', ink: 'var(--sub)' },
};

export function ZoneBadge({ zone }: { zone: Zone }) {
  const s = ZONE_STYLE[zone];
  return (
    <span className="badge" style={{ background: s.bg, color: s.ink, fontWeight: 700 }}>
      {ZONES[zone].label}
    </span>
  );
}

const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('ja-JP') : '');

/** コンサル・責任者向け:自動化の優先順位(設計書「優先順位づけ」) */
export default function Priority({ data, role }: { data: OrgData; role: Role }) {
  const orgId = data.org.id;
  const isConsultant = role === 'consultant';
  const [rows, setRows] = useState<CandidateRow[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api
        .candidates(orgId)
        .then((r) => {
          setRows(r);
          setError(null);
        })
        .catch((err) => setError(errorText(err))),
    [orgId],
  );
  useEffect(() => {
    load();
  }, [load]);

  const items = useMemo(() => (rows ? assess(rows, data.org) : []), [rows, data.org]);
  const order = useMemo(() => ranked(items), [items]);
  const unassessed = rows?.filter((r) => !r.candidate) ?? [];
  const cur = items.find((i) => i.row.task.id === selected) ?? order[0];
  const deptName = useMemo(() => new Map(data.departments.map((d) => [d.id, d.name])), [data.departments]);
  const dept = (id: string | null) => (id && deptName.get(id)) || '部門なし';

  const decide = async (taskId: string, decision: Decision | null) => {
    try {
      await api.decideCandidate(orgId, taskId, decision);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <main className="page" style={{ maxWidth: 1240 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h1 style={{ fontSize: 22 }}>自動化の優先順位</h1>
        <p className="lead">
          業務を、減らせる時間と導入の難しさで並べました。点か業務名を押すと詳細が出ます。区分は「月{data.org.thresholdHours}時間以上」「難しさ{data.org.thresholdDifficulty}点以下」で分け、年間の効果は時給{data.org.hourlyRate.toLocaleString('ja-JP')}円で試算しています。
        </p>
      </div>
      <ErrorNotice message={error} />
      {notice && <p className="notice ok" role="status">{notice}</p>}
      {!rows && !error && <p className="empty">読み込み中…</p>}

      {rows && isConsultant && unassessed.length > 0 && (
        <Unassessed
          orgId={orgId}
          rows={unassessed}
          dept={dept}
          onSaved={async (message) => {
            setNotice(message);
            await load();
          }}
        />
      )}
      {rows && !isConsultant && unassessed.length > 0 && (
        <p className="notice" style={{ background: 'var(--info-tint)', color: 'var(--info-ink)' }}>
          評価待ちの業務が{unassessed.length}件あります。コンサルタントが減らせる時間と難しさを評価すると、ここに並びます。
        </p>
      )}

      {rows && items.length === 0 && (
        <p className="empty card">
          {rows.length === 0
            ? 'まだ確定した業務がありません。担当者が業務を入力して確定すると、ここで評価できます。'
            : 'まだ評価した業務がありません。'}
        </p>
      )}

      {cur && (
        <div className="row" style={{ alignItems: 'flex-start', gap: 20 }}>
          <Matrix items={items} data={data} current={cur.row.task.id} onPick={(id) => { setSelected(id); setEditing(null); }} />
          <section className="card stack" aria-labelledby="detail-title" style={{ flex: '1 1 320px', padding: 20, gap: 14 }}>
            <div className="stack" style={{ gap: 6 }}>
              <div className="row" style={{ gap: 6 }}>
                <span className="badge">{dept(cur.row.task.departmentId)}</span>
                <ZoneBadge zone={cur.zone} />
                {cur.cand.source === 'ai' && <span className="badge">AIの案をもとに評価</span>}
              </div>
              <h2 id="detail-title" style={{ fontSize: 19 }}>{cur.row.task.name}</h2>
            </div>

            {editing === cur.row.task.id ? (
              <AssessForm
                task={cur.row.task}
                initial={{ ...cur.cand, fromAi: cur.cand.source === 'ai' }}
                onCancel={() => setEditing(null)}
                onSave={async (input) => {
                  await api.assessCandidate(orgId, cur.row.task.id, input);
                  setEditing(null);
                  await load();
                }}
              />
            ) : (
              <>
                <dl className="grid2" style={{ margin: 0, gap: 12 }}>
                  <Stat label="今の手間" value={`月 ${hours(cur.monthlyHours)}`} />
                  <Stat label="減らせる見込み" value={`月 ${hours(cur.reduce)}`} accent />
                  <Stat label="年間の効果" value={`約 ${yen(cur.annualYen)}`} />
                  <Stat label="導入の難しさ" value={`${difficultyLabel(cur.cand.difficulty)}(${cur.cand.difficulty}点)`} />
                  <Stat label="導入費用" value={cur.cand.cost === null ? '未入力' : yen(cur.cand.cost)} />
                  <Stat label="回収期間" value={formatPayback(cur.paybackMonths)} />
                </dl>
                <div className="stack" style={{ gap: 4, padding: '12px 14px', borderRadius: 10, background: '#fafaf8' }}>
                  <span className="stat-label">改善案</span>
                  <span style={{ fontSize: 14, lineHeight: 1.7 }}>{cur.cand.proposal || '(まだ書かれていません)'}</span>
                </div>
                {isConsultant && (
                  <button className="btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setEditing(cur.row.task.id)}>
                    評価を直す
                  </button>
                )}
              </>
            )}

            <fieldset className="stack" style={{ gap: 8 }}>
              <legend className="legend">お客様の判断</legend>
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                {DECISIONS.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className="btn"
                    aria-pressed={cur.cand.decision === d.id}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      padding: '0 6px',
                      whiteSpace: 'nowrap',
                      ...(cur.cand.decision === d.id
                        ? { background: 'var(--accent)', borderColor: 'var(--accent)', color: '#fff', fontWeight: 700 }
                        : {}),
                    }}
                    onClick={() => decide(cur.row.task.id, d.id)}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              {cur.cand.decision ? (
                <p className="hint" style={{ margin: 0 }}>
                  {cur.cand.decidedByName}({cur.cand.decidedByRole ? ROLE_LABELS[cur.cand.decidedByRole] : ''})が{shortDate(cur.cand.decidedAt)}に「{decisionLabel(cur.cand.decision)}」を選びました。{' '}
                  <button className="link-btn" style={{ fontWeight: 400 }} onClick={() => decide(cur.row.task.id, null)}>未回答に戻す</button>
                </p>
              ) : (
                <p className="hint" style={{ margin: 0 }}>
                  {isConsultant
                    ? '責任者の方が選びます。打ち合わせの場で代わりに記録することもできます(記録した人が残ります)。'
                    : '「やりたい」を選んだ業務が、効果試算と提案書の対象になります。'}
                </p>
              )}
            </fieldset>
          </section>
        </div>
      )}

      {order.length > 0 && (
        <Section
          title="候補の一覧(おすすめ順)"
          action={<span className="hint">おすすめ順 = 減らせる時間 ÷ 難しさ の大きい順</span>}
        >
          <div className="table-wrap">
            <table style={{ minWidth: 860 }}>
              <thead>
                <tr><th>順位</th><th>業務</th><th>部門</th><th>今の手間</th><th>減らせる見込み</th><th>難しさ</th><th>区分</th><th>お客様の判断</th></tr>
              </thead>
              <tbody>
                {order.map((it, i) => (
                  <tr key={it.row.task.id}>
                    <td style={{ color: 'var(--sub)' }}>{i + 1}</td>
                    <td>
                      <button className="link-btn" onClick={() => { setSelected(it.row.task.id); setEditing(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                        {it.row.task.name}
                      </button>
                    </td>
                    <td>{dept(it.row.task.departmentId)}</td>
                    <td>月 {hours(it.monthlyHours)}</td>
                    <td style={{ fontWeight: 700 }}>月 {hours(it.reduce)}</td>
                    <td>{difficultyLabel(it.cand.difficulty)}({it.cand.difficulty}点)</td>
                    <td><ZoneBadge zone={it.zone} /></td>
                    <td>
                      <span className={`badge ${it.cand.decision === 'want' ? 'accent' : ''}`}>{decisionLabel(it.cand.decision)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </main>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="stack" style={{ gap: 2 }}>
      <dt className="stat-label">{label}</dt>
      <dd style={{ margin: 0, fontSize: 17, fontWeight: 700, color: accent ? 'var(--accent-ink)' : undefined }}>{value}</dd>
    </div>
  );
}

/** 優先順位マトリクス:横=導入の難しさ、縦=減らせる時間。しきい値で4つの区分に分ける */
function Matrix({ items, data, current, onPick }: { items: Assessed[]; data: OrgData; current: string; onPick: (id: string) => void }) {
  const { thresholdHours, thresholdDifficulty } = data.org;
  const maxY = Math.max(thresholdHours * 2, ...items.map((i) => i.reduce * 1.15), 1);
  const xPct = (d: number) => 6 + ((d - 1) / 4) * 88;
  const yPct = (r: number) => 6 + (1 - r / maxY) * 88;
  const tx = xPct(thresholdDifficulty);
  const ty = yPct(thresholdHours);

  // 名前の札どうしが重なるときは、おすすめ順の低いほうを上下にずらす
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 760));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const HEIGHT = 440;
  const placed: { l: number; r: number; t: number; b: number }[] = [];
  const shifts = new Map<string, number>();
  for (const it of ranked(items)) {
    const px = (xPct(it.cand.difficulty) / 100) * width;
    const py = (yPct(it.reduce) / 100) * HEIGHT;
    const w = it.row.task.name.length * 13 + (it.cand.decision === 'want' ? 52 : 40);
    const flip = xPct(it.cand.difficulty) > 60;
    const l = flip ? px + 14 - w : px - 14;
    let chosen = 0;
    for (const step of [0, -40, 40, -80, 80, -120, 120, -160, 160]) {
      const t = py - 18 + step;
      const rect = { l, r: l + w, t, b: t + 36 };
      const inside = rect.t >= 0 && rect.b <= HEIGHT;
      const hit = placed.some((p) => rect.l < p.r + 4 && rect.r > p.l - 4 && rect.t < p.b + 3 && rect.b > p.t - 3);
      if (inside && !hit) {
        chosen = step;
        break;
      }
    }
    placed.push({ l, r: l + w, t: py - 18 + chosen, b: py + 18 + chosen });
    shifts.set(it.row.task.id, chosen);
  }
  const points = items.map((it) => ({ it, x: xPct(it.cand.difficulty), y: yPct(it.reduce), shift: shifts.get(it.row.task.id) ?? 0 }));

  const quad = (z: Zone, style: CSSProperties, align: CSSProperties) => (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        background: ZONE_STYLE[z].bg,
        color: ZONE_STYLE[z].ink,
        padding: '8px 12px',
        fontSize: 13,
        fontWeight: 700,
        display: 'flex',
        ...style,
        ...align,
      }}
    >
      {ZONES[z].label}
    </div>
  );

  return (
    <section className="card" aria-label="優先順位マトリクス" style={{ flex: '999 1 560px', minWidth: 0, padding: '20px 20px 16px' }}>
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', fontSize: 12, color: 'var(--sub)', textAlign: 'center' }}>
          減らせる時間(月)→ 大きい
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div ref={boxRef} style={{ position: 'relative', height: HEIGHT, borderLeft: '1px solid #8a9096', borderBottom: '1px solid #8a9096', overflow: 'hidden' }}>
            {quad('now', { left: 0, top: 0, width: `${tx}%`, height: `${ty}%` }, { alignItems: 'flex-start' })}
            {quad('plan', { left: `${tx}%`, top: 0, right: 0, height: `${ty}%` }, { justifyContent: 'flex-end' })}
            {quad('side', { left: 0, top: `${ty}%`, width: `${tx}%`, bottom: 0 }, { alignItems: 'flex-end' })}
            {quad('skip', { left: `${tx}%`, top: `${ty}%`, right: 0, bottom: 0 }, { alignItems: 'flex-end', justifyContent: 'flex-end' })}
            <span aria-hidden="true" style={{ position: 'absolute', left: 4, top: `calc(${ty}% - 18px)`, fontSize: 11, color: 'var(--sub)' }}>
              月{thresholdHours}時間
            </span>
            {points.map(({ it, x, y, shift }) => {
              const on = it.row.task.id === current;
              const flip = x > 60; // 右側の点は、名前を左に出す
              return (
                <button
                  key={it.row.task.id}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${it.row.task.name}:${ZONES[it.zone].label}、減らせる時間 月${hours(it.reduce)}、難しさ${it.cand.difficulty}点`}
                  onClick={() => onPick(it.row.task.id)}
                  style={{
                    position: 'absolute',
                    left: `${x}%`,
                    top: `calc(${y}% + ${shift}px)`,
                    transform: flip ? 'translate(calc(-100% + 14px), -50%)' : 'translate(-14px, -50%)',
                    minHeight: 36,
                    display: 'flex',
                    flexDirection: flip ? 'row-reverse' : 'row',
                    alignItems: 'center',
                    gap: 6,
                    padding: flip ? '3px 6px 3px 12px' : '3px 12px 3px 6px',
                    borderRadius: 999,
                    border: on ? '2px solid var(--accent)' : '1px solid var(--control)',
                    background: on ? 'var(--accent)' : 'var(--surface)',
                    color: on ? '#fff' : 'var(--ink)',
                    fontSize: 13,
                    fontWeight: on ? 700 : 400,
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                    zIndex: on ? 2 : 1,
                    boxShadow: on ? '0 2px 8px rgba(0,0,0,0.15)' : undefined,
                  }}
                >
                  <span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: '50%', background: on ? '#fff' : 'var(--accent)', flex: 'none' }} />
                  {it.row.task.name}
                  {it.cand.decision === 'want' && <span aria-hidden="true" style={{ fontSize: 11, opacity: 0.85 }}>★</span>}
                </button>
              );
            })}
          </div>
          <div style={{ position: 'relative', height: 20, marginTop: 6, fontSize: 12, color: 'var(--sub)' }}>
            <span style={{ position: 'absolute', left: 0 }}>易しい</span>
            <span style={{ position: 'absolute', left: `${tx}%`, transform: 'translateX(-50%)' }}>{thresholdDifficulty}点</span>
            <span style={{ position: 'absolute', right: 0 }}>難しい</span>
          </div>
          <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--sub)' }}>導入の難しさ → ・ ★=お客様が「やりたい」を選んだ業務</div>
        </div>
      </div>
    </section>
  );
}

/** コンサル向け:評価がまだの業務。AI に初期値を出させるか、手で評価する */
function Unassessed({
  orgId,
  rows,
  dept,
  onSaved,
}: {
  orgId: string;
  rows: CandidateRow[];
  dept: (id: string | null) => string;
  onSaved: (message: string) => Promise<void>;
}) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(rows.slice(0, 30).map((r) => r.task.id)));
  const [manual, setManual] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<(AssessSuggestion & { include: boolean; cost: string })[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.aiStatus().then(setStatus).catch(() => setStatus({ enabled: false, provider: null, model: null, region: '' }));
  }, []);

  const taskOf = (id: string) => rows.find((r) => r.task.id === id)?.task ?? null;
  const pickedIds = rows.filter((r) => picked.has(r.task.id)).map((r) => r.task.id);
  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const destination =
    status?.provider === 'bedrock'
      ? `Amazon Bedrock(モデル:${status.model}、リージョン:${status.region})`
      : status?.provider === 'demo'
        ? 'デモ版のため、AIは呼ばずに簡易ルールで評価します'
        : status?.model ?? '';

  const runAi = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.suggestAssessments(orgId, pickedIds);
      setSuggestions(res.items.filter((s) => taskOf(s.taskId)).map((s) => ({ ...s, include: true, cost: '' })));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const saveSuggestions = async () => {
    if (!suggestions) return;
    setBusy(true);
    setError(null);
    const chosen = suggestions.filter((s) => s.include);
    try {
      for (const s of chosen) {
        await api.assessCandidate(orgId, s.taskId, {
          reduceHours: s.reduceHours,
          difficulty: s.difficulty,
          proposal: s.proposal,
          cost: s.cost.trim() === '' ? null : Number(s.cost),
          fromAi: true,
        });
      }
      setSuggestions(null);
      await onSaved(`${chosen.length}件の評価を確定しました。マトリクスと一覧に加わっています。`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const edit = (i: number, changes: Partial<AssessSuggestion & { include: boolean; cost: string }>) =>
    setSuggestions((cur) => cur && cur.map((s, j) => (j === i ? { ...s, ...changes } : s)));

  if (suggestions) {
    const chosen = suggestions.filter((s) => s.include);
    const invalid = chosen.some((s) => {
      const t = taskOf(s.taskId)!;
      return !(s.reduceHours >= 0 && s.reduceHours <= t.monthlyMinutes / 60 + 1e-9) || (s.cost.trim() !== '' && !(Number(s.cost) >= 0));
    });
    return (
      <Section
        title={`AIの評価案(${suggestions.length}件)`}
        action={<button className="btn small" onClick={() => setSuggestions(null)}>やめる</button>}
      >
        <p className="lead">内容を確かめて、直してから確定してください。確定するまで、お客様の画面には出ません。</p>
        <div className="table-wrap">
          <table style={{ minWidth: 1000 }}>
            <thead>
              <tr><th>確定</th><th>業務</th><th>減らせる時間(月)</th><th>難しさ</th><th>改善案</th><th>導入費用(円・任意)</th></tr>
            </thead>
            <tbody>
              {suggestions.map((s, i) => {
                const t = taskOf(s.taskId)!;
                return (
                  <tr key={s.taskId} style={{ opacity: s.include ? 1 : 0.5 }}>
                    <td>
                      <input type="checkbox" aria-label={`${t.name}を確定する`} checked={s.include} onChange={(e) => edit(i, { include: e.target.checked })} style={{ width: 20, height: 20 }} />
                    </td>
                    <td style={{ minWidth: 160 }}>
                      <strong>{t.name}</strong>
                      <div className="hint">今の手間 月{hours(t.monthlyMinutes / 60)}</div>
                    </td>
                    <td>
                      <input className="input" aria-label="減らせる時間(月)" type="number" min={0} max={t.monthlyMinutes / 60} step={0.5} value={s.reduceHours}
                        onChange={(e) => edit(i, { reduceHours: Number(e.target.value) })} style={{ width: 96, minHeight: 40 }} />
                    </td>
                    <td>
                      <select className="select" aria-label="難しさ" value={s.difficulty} onChange={(e) => edit(i, { difficulty: Number(e.target.value) })} style={{ minHeight: 40 }}>
                        {DIFFICULTY_GUIDE.map((g) => <option key={g.value} value={g.value}>{g.value}点({difficultyLabel(g.value)})</option>)}
                      </select>
                    </td>
                    <td style={{ minWidth: 280 }}>
                      <textarea className="textarea" aria-label="改善案" rows={2} maxLength={500} value={s.proposal} onChange={(e) => edit(i, { proposal: e.target.value })} style={{ width: '100%', minHeight: 40, fontSize: 14 }} />
                    </td>
                    <td>
                      <input className="input" aria-label="導入費用(円)" type="number" min={0} step={1000} value={s.cost} onChange={(e) => edit(i, { cost: e.target.value })} style={{ width: 130, minHeight: 40 }} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ErrorNotice message={error} />
        <div className="row">
          <button className="btn primary" disabled={busy || chosen.length === 0 || invalid} onClick={saveSuggestions}>
            {busy ? '保存中…' : `選んだ${chosen.length}件の評価を確定`}
          </button>
          <span className="hint">難しさ:1=設定の見直しで済む 〜 5=専用のシステム開発が必要</span>
        </div>
      </Section>
    );
  }

  return (
    <Section title={`評価がまだの業務(${rows.length}件)`}>
      <div className="card stack" style={{ gap: 0, padding: 0 }}>
        {rows.map((r) => (
          <div key={r.task.id} style={{ borderBottom: '1px solid #e6e7e3', padding: '10px 16px' }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <label className="row" style={{ gap: 10, cursor: 'pointer' }}>
                <input type="checkbox" checked={picked.has(r.task.id)} onChange={() => toggle(r.task.id)} style={{ width: 20, height: 20 }} />
                <span>
                  <strong>{r.task.name}</strong>
                  <span className="hint"> ・ {dept(r.task.departmentId)} ・ 今の手間 月{hours(r.task.monthlyMinutes / 60)}</span>
                </span>
              </label>
              {manual !== r.task.id && (
                <button className="btn small" onClick={() => setManual(r.task.id)}>手で評価する</button>
              )}
            </div>
            {manual === r.task.id && (
              <div style={{ padding: '12px 0 4px 30px' }}>
                <AssessForm
                  task={r.task}
                  onCancel={() => setManual(null)}
                  onSave={async (input) => {
                    await api.assessCandidate(orgId, r.task.id, input);
                    setManual(null);
                    await onSaved(`「${r.task.name}」の評価を保存しました。`);
                  }}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="stack" style={{ padding: 16, borderRadius: 10, background: 'var(--info-tint)', color: 'var(--info-ink)', gap: 8 }}>
        <strong style={{ fontSize: 14 }}>AIに評価の初期値を出してもらう(送信前の確認)</strong>
        <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.8 }}>
          <li>送り先:{destination || '確認中…'}</li>
          <li>送るのは、チェックした業務の名前・部門・頻度・時間・道具・困っていることだけです。担当者の名前とメモは送りません。</li>
          {status?.provider === 'bedrock' && <li>Amazon Bedrock は、入力と出力を保存・記録せず、モデルの学習にも使いません。</li>}
          <li>AIの案は保存されません。内容を確かめて直してから確定します。送信のたびに「面談メモ(AI)」の「AI送信記録」に残ります。</li>
        </ul>
        {status && !status.enabled && <p className="notice error" style={{ margin: 0 }}>この環境ではAIが設定されていません。手で評価してください。</p>}
      </div>
      <ErrorNotice message={error} />
      <div className="row">
        <button className="btn primary" disabled={busy || pickedIds.length === 0 || pickedIds.length > 30 || !status?.enabled} onClick={runAi}>
          {busy ? 'AIが評価しています…(数秒〜20秒ほど)' : `チェックした${pickedIds.length}件をAIで評価する`}
        </button>
        {pickedIds.length > 30 && <span className="hint">一度に送れるのは30件までです。</span>}
      </div>
    </Section>
  );
}
