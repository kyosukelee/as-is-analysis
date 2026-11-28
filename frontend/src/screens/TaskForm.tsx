import { useState, type FormEvent } from 'react';
import { api, type Frequency, type Me, type Membership, type Task, type TaskInput } from '../lib/api';
import { FREQUENCIES, PAIN_TAGS, TOOLS, formatMinutes } from '../lib/labels';
import type { OrgData } from './OrgView';
import { Chips, ErrorNotice, errorText } from './parts';

const STEP = 30;

function emptyInput(departmentId: string | null): TaskInput {
  return { name: '', frequency: 'm', minutesPerTime: 60, tools: [], painTags: [], memo: '', status: 'confirmed', departmentId };
}

/** 業務の追加・編集(画面イメージ「業務を追加」)。担当者はタップ中心で入力できる */
export default function TaskForm({
  orgId,
  me,
  membership,
  data,
  task,
  onClose,
}: {
  orgId: string;
  me: Me;
  membership: Membership;
  data: OrgData;
  task: Task | null;
  onClose: () => void;
}) {
  const isManager = membership.role !== 'staff';
  const myDept = data.members.find((m) => m.userId === me.user.id)?.departmentId ?? null;
  const [input, setInput] = useState<TaskInput>(() =>
    task
      ? {
          name: task.name,
          frequency: task.frequency,
          minutesPerTime: task.minutesPerTime,
          tools: task.tools,
          painTags: task.painTags,
          memo: task.memo,
          status: task.status,
          departmentId: task.departmentId,
          assigneeId: task.assigneeId,
        }
      : { ...emptyInput(myDept), assigneeId: membership.role === 'owner' ? me.user.id : null },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const set = <K extends keyof TaskInput>(key: K, value: TaskInput[K]) => setInput((cur) => ({ ...cur, [key]: value }));
  const toggle = (key: 'tools' | 'painTags', id: string) =>
    setInput((cur) => ({ ...cur, [key]: cur[key].includes(id) ? cur[key].filter((x) => x !== id) : [...cur[key], id] }));

  const perMonth = FREQUENCIES.find((f) => f.id === input.frequency)!.perMonth;
  const monthly = input.minutesPerTime * perMonth;

  const save = async (status: 'draft' | 'confirmed', next: boolean) => {
    if (!input.name.trim()) {
      setError('業務の名前を入力してください。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body: TaskInput = { ...input, name: input.name.trim(), status };
      if (!isManager) {
        // 担当者は自分が担当になり、部門は登録時の部門が使われる
        delete body.assigneeId;
        delete body.departmentId;
      }
      if (task) await api.updateTask(orgId, task.id, body);
      else await api.createTask(orgId, body);
      if (next && !task) {
        setSaved(`「${body.name}」を保存しました。続けて次の業務を入力できます。`);
        setInput({ ...emptyInput(input.departmentId ?? null), assigneeId: input.assigneeId });
        window.scrollTo({ top: 0 });
      } else {
        onClose();
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!task) return;
    setBusy(true);
    try {
      await api.deleteTask(orgId, task.id);
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save('confirmed', true);
  };

  return (
    <>
      <header className="topbar">
        <div className="row">
          <button className="btn small" onClick={onClose} aria-label="一覧に戻る">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <div>
            <div style={{ fontWeight: 700 }}>{task ? '業務を編集' : '業務を追加'}</div>
            <div className="topbar-org" style={{ fontSize: 12 }}>{membership.orgName}</div>
          </div>
        </div>
      </header>
      <form className="page narrow" onSubmit={submit}>
        {!task && <p className="lead">ふだんの仕事を1つずつ教えてください。分かる範囲で大丈夫です。あとから直せます。</p>}
        {saved && <p className="notice ok" role="status">{saved}</p>}
        {task && task.estimatedFields.length > 0 && (
          <p className="notice ok">AIが推定した項目があります。合っているか確認して、違っていれば直してください。</p>
        )}

        <div className="field">
          <label htmlFor="task-name">業務の名前</label>
          <input id="task-name" className="input" maxLength={100} value={input.name} onChange={(e) => set('name', e.target.value)} />
        </div>

        {isManager && (
          <div className="field">
            <label htmlFor="task-dept">部門</label>
            <select id="task-dept" className="select" value={input.departmentId ?? ''} onChange={(e) => set('departmentId', e.target.value || null)}>
              <option value="">(未設定)</option>
              {data.departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
        )}

        {isManager && (
          <div className="field">
            <label htmlFor="task-assignee">担当者</label>
            <select id="task-assignee" className="select" value={input.assigneeId ?? ''} onChange={(e) => set('assigneeId', e.target.value || null)}>
              <option value="">(未設定)</option>
              {data.members.map((m) => (
                <option key={m.userId} value={m.userId}>{m.name}</option>
              ))}
            </select>
          </div>
        )}

        <fieldset>
          <legend className="legend">どのくらいの頻度ですか</legend>
          <div className="chips">
            {FREQUENCIES.map((f) => (
              <button key={f.id} type="button" className="chip" aria-pressed={input.frequency === f.id} onClick={() => set('frequency', f.id as Frequency)}>
                {f.label}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="field">
          <div className="legend" id="time-label">1回あたりの時間</div>
          <div className="stepper" role="group" aria-labelledby="time-label">
            <button type="button" aria-label="30分減らす" onClick={() => set('minutesPerTime', Math.max(STEP, input.minutesPerTime - STEP))}>−</button>
            <output aria-live="polite">{formatMinutes(input.minutesPerTime)}</output>
            <button type="button" aria-label="30分増やす" onClick={() => set('minutesPerTime', Math.min(2400, input.minutesPerTime + STEP))}>+</button>
          </div>
        </div>

        <fieldset>
          <legend className="legend">使っている道具 <span className="hint">(いくつでも)</span></legend>
          <Chips options={TOOLS} selected={input.tools} onToggle={(id) => toggle('tools', id)} variant="soft" />
        </fieldset>

        <fieldset>
          <legend className="legend">困っていること <span className="hint">(いくつでも)</span></legend>
          <Chips options={PAIN_TAGS} selected={input.painTags} onToggle={(id) => toggle('painTags', id)} variant="warn" />
        </fieldset>

        <div className="field">
          <label htmlFor="task-memo">ひとことメモ <span className="hint">(任意)</span></label>
          <textarea id="task-memo" className="textarea" rows={3} maxLength={1000} value={input.memo} onChange={(e) => set('memo', e.target.value)} />
        </div>

        <div className="summary">
          <div>
            <div style={{ fontSize: 12 }}>この業務の手間</div>
            <div style={{ fontSize: 12 }}>頻度 × 1回の時間で計算</div>
          </div>
          <div style={{ fontSize: 22, fontWeight: 700 }}>月 約{formatMinutes(monthly)}</div>
        </div>

        <ErrorNotice message={error} />
        {task && (
          <button type="button" className="btn danger" disabled={busy} onClick={remove}>この業務を削除</button>
        )}
      </form>
      <div className="bottom-bar">
        <div className="inner">
          <button type="button" className="btn" disabled={busy} onClick={() => save('draft', false)}>下書き保存</button>
          <button type="button" className="btn primary" style={{ flex: 2 }} disabled={busy} onClick={() => save('confirmed', !task)}>
            {task ? '保存' : '保存して次の業務へ'}
          </button>
        </div>
      </div>
    </>
  );
}
