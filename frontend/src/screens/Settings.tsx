import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type { OrgData } from './OrgView';
import { ErrorNotice, errorText } from './parts';

/** コンサル向け: 会社名・時給・区分のしきい値(顧客ごとに変えられる) */
export default function Settings({ data, onChanged }: { data: OrgData; onChanged: () => void }) {
  const [form, setForm] = useState({
    name: data.org.name,
    hourlyRate: String(data.org.hourlyRate),
    thresholdHours: String(data.org.thresholdHours),
    thresholdDifficulty: String(data.org.thresholdDifficulty),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setOk(false);
    try {
      await api.updateOrg(data.org.id, {
        name: form.name.trim(),
        hourlyRate: Number(form.hourlyRate),
        thresholdHours: Number(form.thresholdHours),
        thresholdDifficulty: Number(form.thresholdDifficulty),
      });
      setOk(true);
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof typeof form, label: string, props: Record<string, string | number> = {}) => (
    <div className="field">
      <label htmlFor={`set-${key}`}>{label}</label>
      <input id={`set-${key}`} className="input" required value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
    </div>
  );

  return (
    <main className="page narrow">
      <h1 style={{ fontSize: 22 }}>設定</h1>
      <form className="card stack" onSubmit={submit}>
        {field('name', '会社名', { maxLength: 100 })}
        {field('hourlyRate', '時給(円)', { type: 'number', min: 0, max: 100000, step: 1 })}
        <p className="lead">効果試算(年間の効果)に使います。初期値は2,000円です。</p>
        <h2 style={{ fontSize: 15, marginTop: 8 }}>区分のしきい値</h2>
        <p className="lead">「すぐやる」などの4区分を決める基準です。少人数の会社ほど、月4時間の重みが大きくなります。</p>
        <div className="grid2">
          {field('thresholdHours', '減らせる時間(月・時間)', { type: 'number', min: 0.5, max: 200, step: 0.5 })}
          {field('thresholdDifficulty', '難しさ(1〜5点)', { type: 'number', min: 1, max: 5, step: 0.5 })}
        </div>
        <ErrorNotice message={error} />
        {ok && <p className="notice ok" role="status">保存しました。</p>}
        <button className="btn primary" disabled={busy}>{busy ? '保存中…' : '保存する'}</button>
      </form>
    </main>
  );
}
