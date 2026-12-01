import { idToken } from './auth';
import { demoApi } from './demoApi';
import { ApiError } from './errors';
import { DEMO } from './mode';

export { ApiError };

export type Role = 'consultant' | 'owner' | 'staff';
export type Frequency = 'd' | 'w' | 'm' | 'y';

export interface Membership {
  orgId: string;
  orgName: string;
  role: Role;
}
export interface Me {
  user: { id: string; email: string; isConsultant: boolean };
  memberships: Membership[];
}
export interface Org {
  id: string;
  name: string;
  hourlyRate: number;
  thresholdHours: number;
  thresholdDifficulty: number;
  myRole: Role;
}
export interface Department {
  id: string;
  name: string;
  sortOrder: number;
}
export interface Member {
  userId: string;
  email: string;
  name: string;
  role: Role;
  departmentId: string | null;
}
export interface Task {
  id: string;
  name: string;
  departmentId: string | null;
  assigneeId: string | null;
  frequency: Frequency;
  minutesPerTime: number;
  monthlyMinutes: number;
  tools: string[];
  painTags: string[];
  memo: string;
  source: 'manual' | 'ai';
  status: 'draft' | 'confirmed';
  estimatedFields: string[];
  createdAt: string;
}
export interface AiStatus {
  enabled: boolean;
  provider: string | null;
  model: string | null;
  region: string;
}
/** AI が面談メモから抜き出した業務の候補(まだ登録されていない) */
export interface ExtractItem {
  name: string;
  departmentId: string | null;
  assigneeId: string | null;
  frequency: Frequency;
  minutesPerTime: number;
  tools: string[];
  painTags: string[];
  estimatedFields: string[];
  evidence: string;
}
export interface ExtractResult {
  interviewId: string;
  provider: string;
  model: string;
  items: ExtractItem[];
}
export interface AiLog {
  sentAt: string;
  provider: string | null;
  model: string | null;
  chars: number;
  items: number;
  status: 'ok' | 'failed';
  kind: 'extract' | 'assess';
}
/** お客様の判断:やりたい / 保留 / 対象外 */
export type Decision = 'want' | 'hold' | 'out';
/** 自動化候補の評価(コンサル)と判断(責任者) */
export interface Candidate {
  taskId: string;
  reduceHours: number;
  difficulty: number;
  proposal: string;
  cost: number | null;
  source: 'manual' | 'ai';
  assessedAt: string | null;
  decision: Decision | null;
  decidedByName: string | null;
  decidedByRole: Role | null;
  decidedAt: string | null;
}
export interface CandidateRow {
  task: Task;
  candidate: Candidate | null;
}
export interface AssessInput {
  reduceHours: number;
  difficulty: number;
  proposal: string;
  cost: number | null;
  fromAi?: boolean;
}
/** 優先順位の区分:すぐやる / 計画して取り組む / ついでにやる / 見送り候補 */
export type ZoneId = 'now' | 'plan' | 'side' | 'skip';
/** 提案書に載せる業務(保存した時点の数値を持つ) */
export interface ProposalItem {
  taskId: string;
  name: string;
  department: string;
  monthlyHours: number;
  reduceHours: number;
  difficulty: number;
  zone: ZoneId;
  proposal: string;
  cost: number | null;
}
export interface ProposalDoc {
  title: string;
  recipient: string;
  author: string;
  issuedOn: string;
  hourlyRate: number;
  intro: string;
  current: string;
  plan: string;
  closing: string;
  items: ProposalItem[];
}
export interface ProposalSummary {
  version: number;
  title: string;
  createdAt: string;
  createdByName: string;
}
export type Proposal = ProposalDoc & ProposalSummary;
/** AI が出した評価の初期値(まだ保存されていない) */
export interface AssessSuggestion {
  taskId: string;
  reduceHours: number;
  difficulty: number;
  proposal: string;
}
export type TaskInput = Pick<Task, 'name' | 'frequency' | 'minutesPerTime' | 'tools' | 'painTags' | 'memo' | 'status'> & {
  departmentId?: string | null;
  assigneeId?: string | null;
};


async function request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const token = await idToken(retried);
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && !retried) return request<T>(method, path, body, true);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? '通信に失敗しました。', res.status);
  return data as T;
}

const org = (id: string) => `/orgs/${id}`;

const realApi = {
  me: () => request<Me>('GET', '/me'),
  createOrg: (name: string) => request<Org>('POST', '/orgs', { name }),
  getOrg: (id: string) => request<Org>('GET', org(id)),
  updateOrg: (id: string, changes: Partial<Pick<Org, 'name' | 'hourlyRate' | 'thresholdHours' | 'thresholdDifficulty'>>) =>
    request<Org>('PATCH', org(id), changes),
  departments: (id: string) => request<Department[]>('GET', `${org(id)}/departments`),
  createDepartment: (id: string, name: string) => request<Department>('POST', `${org(id)}/departments`, { name }),
  members: (id: string) => request<Member[]>('GET', `${org(id)}/members`),
  invite: (id: string, input: { email: string; name: string; role: Role; departmentId: string | null }) =>
    request<{ member: Member; loginUrl: string }>('POST', `${org(id)}/members`, input),
  tasks: (id: string, scope: 'mine' | 'all') => request<Task[]>('GET', `${org(id)}/tasks?scope=${scope}`),
  createTask: (id: string, input: TaskInput) => request<Task>('POST', `${org(id)}/tasks`, input),
  updateTask: (id: string, taskId: string, input: Partial<TaskInput>) =>
    request<Task>('PUT', `${org(id)}/tasks/${taskId}`, input),
  deleteTask: (id: string, taskId: string) => request<void>('DELETE', `${org(id)}/tasks/${taskId}`),
  aiStatus: () => request<AiStatus>('GET', '/ai/status'),
  extract: (id: string, note: string, heldOn: string) =>
    request<ExtractResult>('POST', `${org(id)}/interviews/extract`, { note, heldOn }),
  createAiDrafts: (id: string, interviewId: string, items: (ExtractItem & { memo: string })[]) =>
    request<Task[]>('POST', `${org(id)}/tasks/ai-drafts`, { interviewId, items }),
  aiLogs: (id: string) => request<AiLog[]>('GET', `${org(id)}/ai-logs`),
  candidates: (id: string) => request<CandidateRow[]>('GET', `${org(id)}/candidates`),
  assessCandidate: (id: string, taskId: string, input: AssessInput) =>
    request<Candidate>('PUT', `${org(id)}/candidates/${taskId}`, input),
  decideCandidate: (id: string, taskId: string, decision: Decision | null) =>
    request<Candidate>('PUT', `${org(id)}/candidates/${taskId}/decision`, { decision }),
  proposals: (id: string) => request<ProposalSummary[]>('GET', `${org(id)}/proposals`),
  proposal: (id: string, version: number) => request<Proposal>('GET', `${org(id)}/proposals/${version}`),
  saveProposal: (id: string, doc: ProposalDoc) => request<Proposal>('POST', `${org(id)}/proposals`, doc),
  suggestAssessments: (id: string, taskIds: string[]) =>
    request<{ provider: string; model: string; items: AssessSuggestion[] }>('POST', `${org(id)}/candidates/ai-suggestions`, { taskIds }),
};

export type Api = typeof realApi;

/** 本番は API Gateway、デモ版はブラウザの中の模擬 API を使う */
export const api: Api = DEMO ? demoApi : realApi;
