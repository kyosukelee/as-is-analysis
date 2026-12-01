import { useEffect, useMemo, useState } from 'react';
import { api, type CandidateRow, type Role } from '../lib/api';
import { assess, decisionLabel, formatPayback, hours, yen, type Assessed } from '../lib/priority';
import type { OrgData } from './OrgView';
import { ZoneBadge } from './Priority';
import { ErrorNotice, Section, errorText } from './parts';

interface Totals {
  count: number;
  reduce: number;
  monthlyYen: number;
  annualYen: number;
  cost: number;
  missingCost: number;
  payback: number | null;
}

function totals(items: Assessed[]): Totals {
  const reduce = items.reduce((s, i) => s + i.reduce, 0);
  const monthlyYen = items.reduce((s, i) => s + i.monthlyYen, 0);
  const withCost = items.filter((i) => i.cand.cost !== null);
  const cost = withCost.reduce((s, i) => s + (i.cand.cost ?? 0), 0);
  const costMonthly = withCost.reduce((s, i) => s + i.monthlyYen, 0);
  return {
    count: items.length,
    reduce,
    monthlyYen,
    annualYen: monthlyYen * 12,
    cost,
    missingCost: items.length - withCost.length,
    payback: withCost.length === 0 ? null : costMonthly > 0 ? cost / costMonthly : Infinity,
  };
}

/** コンサル・責任者向け:効果試算(設計書「効果試算」) */
export default function Effect({ data, role }: { data: OrgData; role: Role }) {
  const [rows, setRows] = useState<CandidateRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.candidates(data.org.id).then(setRows).catch((err) => setError(errorText(err)));
  }, [data.org.id]);

  const items = useMemo(() => (rows ? assess(rows, data.org) : []).sort((a, b) => b.annualYen - a.annualYen), [rows, data.org]);
  const want = useMemo(() => totals(items.filter((i) => i.cand.decision === 'want')), [items]);
  const all = useMemo(() => totals(items), [items]);
  const rate = data.org.hourlyRate.toLocaleString('ja-JP');

  return (
    <main className="page">
      <div className="stack" style={{ gap: 4 }}>
        <h1 style={{ fontSize: 22 }}>効果試算</h1>
        <p className="lead">
          お客様が「やりたい」を選んだ業務の効果をまとめました。時給{rate}円で試算しています
          {role === 'consultant' ? '(時給は「設定」で変えられます)' : '(時給はコンサルタントが設定します)'}。
        </p>
      </div>
      <ErrorNotice message={error} />
      {!rows && !error && <p className="empty">読み込み中…</p>}

      {rows && (
        <>
          <section aria-label="「やりたい」の合計" className="stack">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
              <Tile label="「やりたい」の業務" value={`${want.count}件`} />
              <Tile label="減らせる時間" value={`月 ${hours(want.reduce)}`} sub={`年 ${hours(want.reduce * 12)}`} />
              <Tile label="年間の効果" value={`約 ${yen(want.annualYen)}`} sub={`月 約${yen(want.monthlyYen)}`} accent />
              <Tile
                label="導入費用の合計"
                value={want.count === want.missingCost ? '未入力' : yen(want.cost)}
                sub={want.missingCost > 0 ? `${want.missingCost}件は未入力` : undefined}
              />
              <Tile label="回収期間" value={formatPayback(want.payback)} sub={want.missingCost > 0 && want.payback !== null ? '費用を入れた業務だけで計算' : undefined} />
            </div>
            {want.count === 0 && (
              <p className="hint" style={{ margin: 0 }}>
                まだ「やりたい」の業務がありません。「優先順位」の画面で、お客様が業務ごとに判断すると、ここに合計が出ます。
              </p>
            )}
          </section>

          <Section title="業務ごとの効果(年間の効果が大きい順)">
            {items.length === 0 ? (
              <p className="empty card">まだ評価した業務がありません。</p>
            ) : (
              <div className="table-wrap">
                <table style={{ minWidth: 900 }}>
                  <thead>
                    <tr><th>業務</th><th>区分</th><th>減らせる時間(月)</th><th>年間の効果</th><th>導入費用</th><th>回収期間</th><th>お客様の判断</th></tr>
                  </thead>
                  <tbody>
                    {items.map((it) => (
                      <tr key={it.row.task.id} style={it.cand.decision === 'want' ? { background: '#f4faf8' } : undefined}>
                        <td style={{ fontWeight: 700 }}>{it.row.task.name}</td>
                        <td><ZoneBadge zone={it.zone} /></td>
                        <td>{hours(it.reduce)}</td>
                        <td style={{ fontWeight: 700 }}>{yen(it.annualYen)}</td>
                        <td>{it.cand.cost === null ? '—' : yen(it.cand.cost)}</td>
                        <td>{formatPayback(it.paybackMonths)}</td>
                        <td><span className={`badge ${it.cand.decision === 'want' ? 'accent' : ''}`}>{decisionLabel(it.cand.decision)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td style={{ fontWeight: 700 }}>評価した業務すべて(参考)</td>
                      <td>{all.count}件</td>
                      <td>{hours(all.reduce)}</td>
                      <td style={{ fontWeight: 700 }}>{yen(all.annualYen)}</td>
                      <td>{all.count === all.missingCost ? '—' : yen(all.cost)}</td>
                      <td>{formatPayback(all.payback)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Section>

          <p className="hint" style={{ margin: 0, lineHeight: 1.8 }}>
            計算のしかた:年間の効果 = 減らせる時間(月)× 12 × 時給 / 回収期間 = 導入費用 ÷(減らせる時間(月)× 時給)。
            減らせる時間は、担当者が入力した今の手間を上限にしています。
          </p>
        </>
      )}
    </main>
  );
}

function Tile({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className={`card stat ${accent ? 'accent' : ''}`} style={{ padding: 14 }}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="hint">{sub}</div>}
    </div>
  );
}
