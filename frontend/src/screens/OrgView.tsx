import { useCallback, useEffect, useState } from 'react';
import { api, type Department, type Me, type Member, type Membership, type Org, type Task } from '../lib/api';
import { ROLE_LABELS } from '../lib/labels';
import AllTasks from './AllTasks';
import Departments from './Departments';
import Effect from './Effect';
import Interview from './Interview';
import Members from './Members';
import MyTasks from './MyTasks';
import Priority from './Priority';
import Proposal from './Proposal';
import Settings from './Settings';
import TaskForm from './TaskForm';
import { Brand, ErrorNotice, errorText } from './parts';

type Tab = 'mine' | 'all' | 'interview' | 'priority' | 'effect' | 'proposal' | 'members' | 'departments' | 'settings';
const TAB_LABELS: Record<Tab, string> = {
  mine: 'わたしの業務',
  all: '業務一覧',
  interview: '面談メモ(AI)',
  priority: '優先順位',
  effect: '効果試算',
  proposal: '提案書',
  members: 'メンバー',
  departments: '部門',
  settings: '設定',
};
const TABS_BY_ROLE = {
  staff: ['mine'],
  owner: ['mine', 'all', 'priority', 'effect', 'proposal', 'members', 'departments'],
  consultant: ['all', 'interview', 'priority', 'effect', 'proposal', 'members', 'departments', 'settings'],
} as const satisfies Record<Membership['role'], readonly Tab[]>;

export interface OrgData {
  org: Org;
  departments: Department[];
  members: Member[];
  tasks: Task[];
}

/** 1つの顧客企業の画面。役割によって見えるタブが変わる */
export default function OrgView({
  me,
  membership,
  onBack,
  onLogout,
}: {
  me: Me;
  membership: Membership;
  onBack?: () => void;
  onLogout: () => void;
}) {
  const tabs: readonly Tab[] = TABS_BY_ROLE[membership.role];
  const [tab, setTab] = useState<Tab>(tabs[0]);
  const [data, setData] = useState<OrgData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const isManager = membership.role !== 'staff';
  const orgId = membership.orgId;

  const load = useCallback(async () => {
    try {
      const [org, departments, members, tasks] = await Promise.all([
        api.getOrg(orgId),
        api.departments(orgId),
        isManager ? api.members(orgId) : Promise.resolve([] as Member[]),
        api.tasks(orgId, isManager ? 'all' : 'mine'),
      ]);
      setData({ org, departments, members, tasks });
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, [orgId, isManager]);

  useEffect(() => {
    load();
  }, [load]);

  if (editing) {
    return (
      <TaskForm
        orgId={orgId}
        me={me}
        membership={membership}
        data={data!}
        task={editing === 'new' ? null : editing}
        onClose={() => {
          setEditing(null);
          load();
        }}
      />
    );
  }

  return (
    <>
      <header className="topbar">
        <div className="row">
          {onBack && (
            <button className="btn small" onClick={onBack} aria-label="顧客企業の一覧に戻る">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
          )}
          <Brand sub={`${membership.orgName} · ${ROLE_LABELS[membership.role]}`} />
        </div>
        <button className="btn small" onClick={onLogout}>ログアウト</button>
      </header>
      {tabs.length > 1 && (
        <nav className="tabs" aria-label="メニュー">
          {tabs.map((t) => (
            <button key={t} className="tab" aria-current={t === tab ? 'page' : undefined} onClick={() => setTab(t)}>
              {TAB_LABELS[t]}
            </button>
          ))}
        </nav>
      )}
      <ErrorNotice message={error} />
      {!data && !error && <p className="empty">読み込み中…</p>}
      {data && tab === 'mine' && (
        <MyTasks me={me} membership={membership} data={data} onEdit={setEditing} onAdd={() => setEditing('new')} onReload={load} />
      )}
      {data && tab === 'all' && <AllTasks data={data} onEdit={setEditing} onAdd={() => setEditing('new')} />}
      {data && tab === 'interview' && <Interview data={data} onChanged={load} />}
      {data && tab === 'priority' && <Priority data={data} role={membership.role} />}
      {data && tab === 'effect' && <Effect data={data} role={membership.role} />}
      {data && tab === 'proposal' && <Proposal data={data} role={membership.role} me={me} />}
      {data && tab === 'members' && <Members membership={membership} data={data} onChanged={load} />}
      {data && tab === 'departments' && <Departments membership={membership} data={data} onChanged={load} />}
      {data && tab === 'settings' && <Settings data={data} onChanged={load} />}
    </>
  );
}
