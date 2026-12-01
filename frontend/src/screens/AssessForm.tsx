import { useState } from 'react';
import type { AssessInput, Task } from '../lib/api';
import { DIFFICULTY_GUIDE, difficultyLabel, hours } from '../lib/priority';
import { ErrorNotice, errorText } from './parts';

/** コンサル向け:1つの業務の評価(減らせる時間・難しさ・改善案・導入費用)を入力する */
export default function AssessForm({
  task,
  initial,
  onSave,
  onCancel,
}: {
  task: Task;
  initial?: Partial<AssessInput>;
  onSave: (input: AssessInput) => Promise<void>;
  onCancel: () => void;
}) {
  const monthly = task.monthlyMinutes / 60;
  const [reduce, setReduce] = useState(initial?.reduceHours !== undefined ? String(initial.reduceHours) : '');
  const [difficulty, setDifficulty] = useState<number | null>(initial?.difficulty ?? null);
  const [proposal, setProposal] = useState(initial?.proposal ?? '');
  const [cost, setCost] = useState(initial?.cost !== undefined && initial.cost !== null ? String(initial.cost) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reduceNum = Number(reduce);
  const reduceOk = reduce.trim() !== '' && reduceNum >= 0 && reduceNum <= monthly + 1e-9;
  const costOk = cost.trim() === '' || (Number.isInteger(Number(cost)) && Number(cost) >= 0);
  const id = `assess-${task.id}`;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave({
        reduceHours: reduceNum,
        difficulty: difficulty!,
        proposal: proposal.trim(),
        cost: cost.trim() === '' ? null : Number(cost),
        fromAi: initial?.fromAi,
      });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="stack" aria-label={`${task.name}の評価`}>
      <div className="field">
        <label htmlFor={`${id}-reduce`}>
          減らせる時間(月・時間) <span className="hint">今の手間は月{hours(monthly)}です</span>
        </label>
        <input
          id={`${id}-reduce`}
          className="input"
          type="number"
          inputMode="decimal"
          min={0}
          max={monthly}
          step={0.5}
          value={reduce}
          onChange={(e) => setReduce(e.target.value)}
          style={{ maxWidth: 180 }}
        />
        {reduce.trim() !== '' && !reduceOk && <span className="hint" style={{ color: 'var(--danger)' }}>0〜{hours(monthly)}の範囲で入力してください。</span>}
      </div>
      <fieldset>
        <legend className="legend">導入の難しさ</legend>
        <div className="chips">
          {DIFFICULTY_GUIDE.map((g) => (
            <button
              key={g.value}
              type="button"
              className="chip"
              aria-pressed={difficulty === g.value}
              aria-label={`${g.value}点(${difficultyLabel(g.value)}):${g.label}`}
              onClick={() => setDifficulty(g.value)}
            >
              {g.value}点
            </button>
          ))}
        </div>
        <p className="hint" style={{ margin: '6px 0 0' }}>
          {difficulty ? `${difficulty}点(${difficultyLabel(difficulty)}):${DIFFICULTY_GUIDE[difficulty - 1].label}` : '1点=設定の見直しで済む 〜 5点=専用のシステム開発が必要'}
        </p>
      </fieldset>
      <div className="field">
        <label htmlFor={`${id}-proposal`}>改善案 <span className="hint">(任意)</span></label>
        <textarea id={`${id}-proposal`} className="textarea" rows={3} maxLength={500} value={proposal} onChange={(e) => setProposal(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-cost`}>導入費用(円) <span className="hint">(任意。入れると回収期間を計算します)</span></label>
        <input
          id={`${id}-cost`}
          className="input"
          type="number"
          inputMode="numeric"
          min={0}
          step={1000}
          value={cost}
          onChange={(e) => setCost(e.target.value)}
          style={{ maxWidth: 220 }}
        />
      </div>
      <ErrorNotice message={error} />
      <div className="row">
        <button className="btn primary" disabled={busy || !reduceOk || !difficulty || !costOk} onClick={save}>
          {busy ? '保存中…' : '評価を保存'}
        </button>
        <button className="btn" disabled={busy} onClick={onCancel}>やめる</button>
      </div>
    </div>
  );
}
