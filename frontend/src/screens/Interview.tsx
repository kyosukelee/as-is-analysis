import { useEffect, useMemo, useState } from 'react';
import { api, type AiLog, type AiStatus, type ExtractItem, type ExtractResult, type Frequency } from '../lib/api';
import { FREQUENCIES, formatMinutes, painLabel, toolLabel } from '../lib/labels';
import type { OrgData } from './OrgView';
import { ErrorNotice, Section, errorText } from './parts';

const NOTE_MAX = 8000;
const SAMPLE_NOTE = `面談メモ(経理 山田さん)
・請求書の発行:毎月。受注一覧のExcelから手で写していて、半日かかる。社長の確認待ちで止まることがある
・入金の確認:毎週1時間くらい。ネットバンキングの明細をExcelに転記している
・経費精算のチェック:毎月、紙の領収書と申請書を突き合わせて押印。3時間
・取引先台帳の更新:メールで届いた変更をExcelに反映している`;

type Row = ExtractItem & { include: boolean };

const today = () => new Date().toISOString().slice(0, 10);

/** コンサル向け:面談メモから AI で業務一覧の下書きを作る(設計書「面談メモからのAI下書き」) */
export default function Interview({ data, onChanged }: { data: OrgData; onChanged: () => void }) {
  const orgId = data.org.id;
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [logs, setLogs] = useState<AiLog[]>([]);
  const [note, setNote] = useState('');
  const [heldOn, setHeldOn] = useState(today());
  const [checked, setChecked] = useState(false);
  const [result, setResult] = useState<ExtractResult | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const loadLogs = () => api.aiLogs(orgId).then(setLogs).catch(() => undefined);
  useEffect(() => {
    api.aiStatus().then(setStatus).catch(() => setStatus({ enabled: false, provider: null, model: null, region: '' }));
    loadLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  const staff = useMemo(() => data.members.filter((m) => m.role !== 'consultant'), [data.members]);
  const selected = rows.filter((r) => r.include);

  const extract = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const res = await api.extract(orgId, note.trim(), heldOn);
      setResult(res);
      setRows(res.items.map((it) => ({ ...it, include: true })));
      if (res.items.length === 0) setError('業務を見つけられませんでした。メモの書き方を変えて、もう一度お試しください。');
      loadLogs();
    } catch (err) {
      setError(errorText(err));
      loadLogs();
    } finally {
      setBusy(false);
    }
  };

  const update = (i: number, changes: Partial<Row>) =>
    setRows((cur) =>
      cur.map((r, j) => {
        if (j !== i) return r;
        // 人が直した項目は「推定」の印を外す
        const edited = [
          ...('frequency' in changes ? ['frequency'] : []),
          ...('minutesPerTime' in changes ? ['minutes_per_time'] : []),
        ];
        return { ...r, ...changes, estimatedFields: r.estimatedFields.filter((f) => !edited.includes(f)) };
      }),
    );

  const register = async () => {
    if (!result) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createAiDrafts(
        orgId,
        result.interviewId,
        selected.map(({ include: _include, ...item }) => ({ ...item, name: item.name.trim(), memo: item.evidence })),
      );
      setDone(`${created.length}件をAI下書きとして登録しました。担当者の「わたしの業務」に、確認待ちとして表示されます。`);
      setResult(null);
      setRows([]);
      setNote('');
      setChecked(false);
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const destination =
    status?.provider === 'bedrock'
      ? `Amazon Bedrock(モデル:${status.model}、リージョン:${status.region})`
      : status?.provider === 'demo'
        ? 'デモ版のため、AIは呼ばずに簡易ルールで読み取ります'
        : status?.model ?? '';

  return (
    <main className="page">
      <div className="stack" style={{ gap: 4 }}>
        <h1 style={{ fontSize: 22 }}>面談メモから業務を抜き出す</h1>
        <p className="lead">
          面談のメモを貼り付けると、AIが業務一覧の下書きを作ります。内容を確かめてから登録すると、担当者の画面に「AI下書き」として届き、担当者が確定します。
        </p>
      </div>

      {status && !status.enabled && (
        <p className="notice error">この環境ではAIが設定されていません。デプロイ時に aiModelId を指定すると使えるようになります。</p>
      )}
      {done && <p className="notice ok" role="status">{done}</p>}

      {!result && (
        <section className="card stack" aria-label="面談メモの入力">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="field" style={{ maxWidth: 220 }}>
              <label htmlFor="held-on">面談日</label>
              <input id="held-on" className="input" type="date" value={heldOn} onChange={(e) => setHeldOn(e.target.value)} />
            </div>
            <button type="button" className="btn small" onClick={() => setNote(SAMPLE_NOTE)}>見本のメモを入れる</button>
          </div>
          <div className="field">
            <label htmlFor="note">
              面談メモ <span className="hint">({note.length.toLocaleString()} / {NOTE_MAX.toLocaleString()}文字)</span>
            </label>
            <textarea
              id="note"
              className="textarea"
              rows={12}
              maxLength={NOTE_MAX}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={'例:\n・請求書の発行:毎月、受注一覧から手で写している。半日かかる'}
            />
          </div>

          <div className="stack" style={{ padding: 16, borderRadius: 10, background: 'var(--info-tint)', color: 'var(--info-ink)', gap: 8 }}>
            <strong style={{ fontSize: 14 }}>送信前の確認</strong>
            <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.8 }}>
              <li>送り先:{destination || '確認中…'}</li>
              <li>送るのは、上の面談メモの本文だけです。部門名と、この会社の担当者名も一緒に送り、担当者の割り当てに使います。</li>
              {status?.provider === 'bedrock' && <li>Amazon Bedrock は、入力と出力を保存・記録せず、モデルの学習にも使いません。</li>}
              <li>送信のたびに、下の「AI送信記録」に残ります。</li>
            </ul>
            <label className="row" style={{ alignItems: 'flex-start', gap: 10, fontSize: 14 }}>
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} style={{ width: 20, height: 20, marginTop: 2 }} />
              <span>取引先の名前や連絡先など、業務の抜き出しに必要ない個人情報をメモから消したことを確認しました</span>
            </label>
          </div>
          <ErrorNotice message={error} />
          <button
            className="btn primary"
            disabled={busy || !checked || note.trim().length < 20 || !status?.enabled}
            onClick={extract}
          >
            {busy ? 'AIが読み取っています…(数秒〜20秒ほど)' : 'AIで業務を抜き出す'}
          </button>
        </section>
      )}

      {result && (
        <Section
          title={`AIの結果(${rows.length}件)`}
          action={
            <button className="btn small" onClick={() => { setResult(null); setRows([]); setError(null); }}>
              メモに戻る
            </button>
          }
        >
          <p className="lead">
            登録する業務にチェックを付け、名前・部門・担当者・頻度・時間を直してください。「推定」はAIがメモから読み取れずに推定した値です。
          </p>
          <div className="table-wrap">
            <table style={{ minWidth: 980 }}>
              <thead>
                <tr>
                  <th>登録</th>
                  <th>業務</th>
                  <th>部門</th>
                  <th>担当者</th>
                  <th>頻度</th>
                  <th>1回の時間(分)</th>
                  <th>道具・困りごと</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} style={{ opacity: r.include ? 1 : 0.5 }}>
                    <td>
                      <input type="checkbox" aria-label={`${r.name}を登録する`} checked={r.include} onChange={(e) => update(i, { include: e.target.checked })} style={{ width: 20, height: 20 }} />
                    </td>
                    <td style={{ minWidth: 220 }}>
                      <input className="input" aria-label="業務の名前" value={r.name} maxLength={100} onChange={(e) => update(i, { name: e.target.value })} style={{ width: '100%', minHeight: 40 }} />
                      {r.evidence && <div className="hint" style={{ marginTop: 4 }}>根拠:{r.evidence}</div>}
                    </td>
                    <td>
                      <select className="select" aria-label="部門" value={r.departmentId ?? ''} onChange={(e) => update(i, { departmentId: e.target.value || null })} style={{ minHeight: 40 }}>
                        <option value="">(未設定)</option>
                        {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    </td>
                    <td>
                      <select className="select" aria-label="担当者" value={r.assigneeId ?? ''} onChange={(e) => update(i, { assigneeId: e.target.value || null })} style={{ minHeight: 40 }}>
                        <option value="">(未設定)</option>
                        {staff.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
                      </select>
                    </td>
                    <td>
                      <select className="select" aria-label="頻度" value={r.frequency} onChange={(e) => update(i, { frequency: e.target.value as Frequency })} style={{ minHeight: 40 }}>
                        {FREQUENCIES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                      </select>
                      {r.estimatedFields.includes('frequency') && <div><span className="badge">推定</span></div>}
                    </td>
                    <td>
                      <input
                        className="input"
                        aria-label="1回の時間(分)"
                        type="number"
                        min={5}
                        max={2400}
                        step={5}
                        value={r.minutesPerTime}
                        onChange={(e) => update(i, { minutesPerTime: Number(e.target.value) })}
                        style={{ width: 96, minHeight: 40 }}
                      />
                      <div className="hint">{formatMinutes(r.minutesPerTime)}</div>
                      {r.estimatedFields.includes('minutes_per_time') && <span className="badge">推定</span>}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        {r.tools.map((t) => <span key={t} className="badge">{toolLabel(t)}</span>)}
                        {r.painTags.map((p) => <span key={p} className="tag">{painLabel(p)}</span>)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ErrorNotice message={error} />
          <div className="row">
            <button
              className="btn primary"
              disabled={busy || selected.length === 0 || selected.some((r) => !r.name.trim() || !(r.minutesPerTime >= 5 && r.minutesPerTime <= 2400))}
              onClick={register}
            >
              {busy ? '登録中…' : `選んだ${selected.length}件をAI下書きとして登録`}
            </button>
            <span className="hint">担当者が未設定の業務は、業務一覧からあとで割り当てられます。</span>
          </div>
        </Section>
      )}

      <Section title="AI送信記録">
        {logs.length === 0 ? (
          <p className="empty card">まだ送信していません。</p>
        ) : (
          <div className="table-wrap">
            <table style={{ minWidth: 720 }}>
              <thead>
                <tr><th>日時</th><th>内容</th><th>送り先</th><th>文字数</th><th>件数</th><th>結果</th></tr>
              </thead>
              <tbody>
                {logs.map((l, i) => (
                  <tr key={i}>
                    <td>{new Date(l.sentAt).toLocaleString('ja-JP')}</td>
                    <td>{l.kind === 'assess' ? '優先順位の評価' : '面談メモの抽出'}</td>
                    <td>{l.model}</td>
                    <td>{l.chars.toLocaleString()}</td>
                    <td>{l.items}件</td>
                    <td>{l.status === 'ok' ? <span className="badge accent">成功</span> : <span className="tag">失敗</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </main>
  );
}
