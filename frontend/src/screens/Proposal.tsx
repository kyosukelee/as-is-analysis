import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { api, type CandidateRow, type Me, type ProposalDoc, type ProposalItem, type ProposalSummary, type Role } from '../lib/api';
import { ZONES, difficultyLabel, hours, yen } from '../lib/priority';
import { buildDraft, itemAnnual, itemPayback, itemsFrom, planText, proposalTotals, refreshItems } from '../lib/proposal';
import type { OrgData } from './OrgView';
import { ErrorNotice, errorText } from './parts';

type Shown =
  | { kind: 'saved'; summary: ProposalSummary; doc: ProposalDoc }
  | { kind: 'draft'; base: number | null; doc: ProposalDoc; dirty: boolean };

const formatDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}年${m}月${d}日`;
};
const versionLabel = (p: ProposalSummary) => `第${p.version}版(${new Date(p.createdAt).toLocaleDateString('ja-JP')}・${p.createdByName})`;

/** コンサル・責任者向け:提案書(設計書「提案書出力」)。PDF はブラウザの印刷から保存する */
export default function Proposal({ data, role, me }: { data: OrgData; role: Role; me: Me }) {
  const orgId = data.org.id;
  const isConsultant = role === 'consultant';
  const [versions, setVersions] = useState<ProposalSummary[] | null>(null);
  const [rows, setRows] = useState<CandidateRow[] | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const deptName = useMemo(() => {
    const m = new Map(data.departments.map((d) => [d.id, d.name]));
    return (id: string | null) => (id && m.get(id)) || '';
  }, [data.departments]);
  const freshItems = useMemo(() => (rows ? itemsFrom(rows, data.org, deptName) : []), [rows, data.org, deptName]);

  const openVersion = useCallback(
    async (summary: ProposalSummary) => {
      const p = await api.proposal(orgId, summary.version);
      setShown({ kind: 'saved', summary, doc: p });
      setEditing(false);
    },
    [orgId],
  );

  const newDraft = useCallback(
    (r: CandidateRow[]) => {
      setShown({ kind: 'draft', base: null, doc: buildDraft(r, data.org, data.members, me.user.id, deptName), dirty: false });
      setEditing(true);
    },
    [data.org, data.members, me.user.id, deptName],
  );

  useEffect(() => {
    (async () => {
      try {
        const [v, r] = await Promise.all([api.proposals(orgId), api.candidates(orgId)]);
        setVersions(v);
        setRows(r);
        if (v.length) await openVersion(v[0]);
        else if (isConsultant && itemsFrom(r, data.org, deptName).length) newDraft(r);
      } catch (err) {
        setError(errorText(err));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  const change = (patch: Partial<ProposalDoc>) =>
    setShown((cur) => {
      if (!cur) return cur;
      const base = cur.kind === 'saved' ? cur.summary.version : cur.base;
      return { kind: 'draft', base, doc: { ...cur.doc, ...patch }, dirty: true };
    });

  const save = async () => {
    if (!shown) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await api.saveProposal(orgId, shown.doc);
      const list = await api.proposals(orgId);
      setVersions(list);
      setShown({ kind: 'saved', summary: saved, doc: saved });
      setEditing(false);
      setNotice(`第${saved.version}版として保存しました。責任者の方もこの版を開いて、PDFで保存できます。`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const print = () => {
    setEditing(false);
    // 編集欄を閉じて、文書の形に描き直してから印刷する
    setTimeout(() => window.print(), 50);
  };

  const selectValue = shown ? (shown.kind === 'saved' ? String(shown.summary.version) : 'draft') : '';
  const wantCount = freshItems.length;
  const dirty = shown?.kind === 'draft' && shown.dirty;
  const outdated =
    shown &&
    rows &&
    JSON.stringify(shown.doc.items.map(({ proposal: _p, ...rest }) => rest)) !==
      JSON.stringify(freshItems.map(({ proposal: _p, ...rest }) => rest));

  return (
    <main className="page proposal-page" style={{ maxWidth: 1000 }}>
      <div className="stack no-print" style={{ gap: 4 }}>
        <h1 style={{ fontSize: 22 }}>提案書</h1>
        <p className="lead">
          お客様が「やりたい」を選んだ業務をもとに、提案書の下書きを作ります。
          {isConsultant ? '文面を直して版として保存し、PDFで保存してお渡しします。' : 'コンサルタントが保存した版を開いて、PDFで保存できます。'}
        </p>
      </div>
      <ErrorNotice message={error} />
      {notice && <p className="notice ok no-print" role="status">{notice}</p>}
      {(!versions || !rows) && !error && <p className="empty">読み込み中…</p>}

      {versions && rows && (
        <div className="card stack no-print" style={{ padding: 14, gap: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="row">
              <label htmlFor="proposal-version" className="stat-label">表示する版</label>
              <select
                id="proposal-version"
                className="select"
                value={selectValue}
                onChange={(e) => {
                  setNotice(null);
                  if (e.target.value === 'draft') newDraft(rows);
                  else openVersion(versions.find((v) => String(v.version) === e.target.value)!).catch((err) => setError(errorText(err)));
                }}
                style={{ minHeight: 40 }}
              >
                {shown?.kind === 'draft' && (
                  <option value="draft">{shown.base ? `下書き(第${shown.base}版をもとに編集中)` : '新しい下書き(未保存)'}</option>
                )}
                {isConsultant && shown?.kind !== 'draft' && wantCount > 0 && <option value="draft">新しい下書きを作る</option>}
                {versions.map((v) => (
                  <option key={v.version} value={v.version}>{versionLabel(v)}</option>
                ))}
                {!shown && <option value="">(まだありません)</option>}
              </select>
              {dirty && <span className="hint">保存していない変更があります。版を切り替えると消えます。</span>}
            </div>
            {shown && (
              <div className="row">
                {isConsultant && (
                  <button className="btn" onClick={() => setEditing((e) => !e)} aria-pressed={editing}>
                    {editing ? 'プレビュー' : '編集する'}
                  </button>
                )}
                {isConsultant && shown.kind === 'draft' && (
                  <button className="btn primary" disabled={busy} onClick={save}>
                    {busy ? '保存中…' : `保存して第${(versions[0]?.version ?? 0) + 1}版にする`}
                  </button>
                )}
                <button className={`btn ${shown.kind === 'saved' || !isConsultant ? 'primary' : ''}`} onClick={print}>
                  PDFで保存(印刷)
                </button>
              </div>
            )}
          </div>
          {shown && isConsultant && editing && outdated && (
            <div className="row" style={{ justifyContent: 'space-between', background: 'var(--info-tint)', color: 'var(--info-ink)', padding: '8px 12px', borderRadius: 8 }}>
              <span style={{ fontSize: 13 }}>優先順位の評価や判断が、この提案書を作ったあとに変わっています。</span>
              <button
                className="btn small"
                onClick={() => {
                  const next = refreshItems(shown.doc, freshItems);
                  change({ items: next.items, plan: planText(next.items) });
                }}
              >
                最新の評価を取り込む
              </button>
            </div>
          )}
          {shown && (
            <p className="hint" style={{ margin: 0 }}>
              PDFで保存:印刷の画面が開いたら、送信先(プリンター)を「PDFに保存」にして保存してください。
              {shown.kind === 'draft' && isConsultant && ' 保存前の下書きも印刷できますが、お渡しする前に版として保存しておくと、あとで同じ内容を開けます。'}
            </p>
          )}
        </div>
      )}

      {versions && rows && !shown && (
        <p className="empty card">
          {isConsultant
            ? wantCount === 0
              ? 'まだ「やりたい」の業務がありません。「優先順位」の画面で、お客様が業務ごとに判断すると、提案書の下書きを作れます。'
              : ''
            : 'まだ保存された提案書がありません。コンサルタントが作成すると、ここで開いてPDFで保存できます。'}
        </p>
      )}

      {shown && <ProposalDocument doc={shown.doc} editable={isConsultant && editing} onChange={change} />}
    </main>
  );
}

/** 提案書の本文。画面では A4 の紙に見立てて表示し、印刷ではこの部分だけを出す */
function ProposalDocument({ doc, editable, onChange }: { doc: ProposalDoc; editable: boolean; onChange: (p: Partial<ProposalDoc>) => void }) {
  const t = proposalTotals(doc);
  const rate = doc.hourlyRate.toLocaleString('ja-JP');
  const setItem = (i: number, patch: Partial<ProposalItem>) => onChange({ items: doc.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) });

  // 部品として定義すると入力のたびに作り直されて入力欄が外れるため、関数として呼ぶ
  const text = (field: 'intro' | 'current' | 'plan' | 'closing', label: string) =>
    editable ? (
      <AutoText aria-label={label} value={doc[field]} maxLength={field === 'closing' ? 2000 : 3000} onChange={(v) => onChange({ [field]: v })} />
    ) : (
      <p className="doc-text">{doc[field]}</p>
    );

  return (
    <article className={`print-doc ${editable ? 'editing' : ''}`} aria-label="提案書">
      <header className="doc-head">
        <div className="doc-meta">
          {editable ? (
            <input className="doc-input" type="date" aria-label="日付" value={doc.issuedOn} onChange={(e) => onChange({ issuedOn: e.target.value })} style={{ width: 170, textAlign: 'right' }} />
          ) : (
            <span>{formatDate(doc.issuedOn)}</span>
          )}
        </div>
        {editable ? (
          <input className="doc-input doc-recipient" aria-label="宛名" value={doc.recipient} maxLength={100} onChange={(e) => onChange({ recipient: e.target.value })} />
        ) : (
          <p className="doc-recipient">{doc.recipient}</p>
        )}
        {editable ? (
          <input className="doc-input doc-title" aria-label="表題" value={doc.title} maxLength={100} onChange={(e) => onChange({ title: e.target.value })} />
        ) : (
          <h2 className="doc-title">{doc.title}</h2>
        )}
        <div className="doc-meta">
          {editable ? (
            <input className="doc-input" aria-label="提出者" value={doc.author} maxLength={100} placeholder="提出者の名前" onChange={(e) => onChange({ author: e.target.value })} style={{ width: 260, textAlign: 'right' }} />
          ) : (
            doc.author && <span>{doc.author}</span>
          )}
        </div>
      </header>

      <h3 className="doc-h">1. はじめに</h3>
      {text('intro', 'はじめに')}

      <h3 className="doc-h">2. 現状</h3>
      {text('current', '現状')}

      <h3 className="doc-h">3. 取り組む業務と改善案</h3>
      {doc.items.map((it, i) => (
        <section key={it.taskId} className="doc-item">
          <div className="doc-item-head">
            <strong>
              {i + 1}. {it.name}
            </strong>
            <span className="doc-chip">{ZONES[it.zone].label}</span>
            {it.department && <span className="doc-sub">{it.department}</span>}
          </div>
          <dl className="doc-figures">
            <Fig label="今の手間" value={`月 ${hours(it.monthlyHours)}`} />
            <Fig label="減らせる時間" value={`月 ${hours(it.reduceHours)}`} strong />
            <Fig label="年間の効果" value={`約 ${itemAnnual(it, doc.hourlyRate)}`} strong />
            <Fig label="導入の難しさ" value={difficultyLabel(it.difficulty)} />
            <Fig label="導入費用" value={it.cost === null ? '別途お見積もり' : yen(it.cost)} />
            <Fig label="回収期間" value={itemPayback(it, doc.hourlyRate)} />
          </dl>
          <div className="doc-proposal">
            <span className="doc-sub">改善案</span>
            {editable ? (
              <AutoText aria-label={`${it.name}の改善案`} value={it.proposal} maxLength={500} onChange={(v) => setItem(i, { proposal: v })} />
            ) : (
              <p className="doc-text" style={{ margin: 0 }}>{it.proposal || '(打ち合わせのうえで具体化します)'}</p>
            )}
          </div>
        </section>
      ))}

      <div className="doc-keep">
      <h3 className="doc-h">4. 効果のまとめ</h3>
      <table className="doc-totals">
        <tbody>
          <tr><th>対象の業務</th><td>{t.count}件</td></tr>
          <tr><th>減らせる時間</th><td>月 {hours(t.reduce)}(年 {hours(t.reduce * 12)})</td></tr>
          <tr><th>年間の効果</th><td><strong>約 {yen(t.annualYen)}</strong></td></tr>
          <tr><th>導入費用</th><td>{t.count === t.missingCost ? '別途お見積もり' : `${yen(t.cost)}${t.missingCost ? `(ほかに${t.missingCost}件は別途お見積もり)` : ''}`}</td></tr>
          <tr><th>回収期間の目安</th><td>{t.payback}{t.missingCost > 0 && t.count > t.missingCost ? '(費用が決まっている業務で計算)' : ''}</td></tr>
        </tbody>
      </table>
      <p className="doc-note">
        金額は時給{rate}円で試算した目安です。年間の効果 = 減らせる時間(月)× 12 × 時給、回収期間 = 導入費用 ÷(減らせる時間(月)× 時給)。
      </p>
      </div>

      <h3 className="doc-h">5. 進め方</h3>
      {text('plan', '進め方')}

      <h3 className="doc-h">6. おわりに</h3>
      {text('closing', 'おわりに')}
    </article>
  );
}

function Fig({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd style={strong ? { fontWeight: 700 } : undefined}>{value}</dd>
    </div>
  );
}

/** 文の長さに合わせて高さが伸びる入力欄 */
function AutoText({ value, onChange, maxLength, style, ...rest }: { value: string; onChange: (v: string) => void; maxLength: number; style?: CSSProperties; 'aria-label': string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight + 2}px`;
    }
  }, [value]);
  return <textarea ref={ref} className="doc-input doc-area" value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} style={style} rows={2} {...rest} />;
}
