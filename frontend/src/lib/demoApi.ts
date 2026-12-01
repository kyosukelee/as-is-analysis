// デモ版の模擬 API。本番のバックエンド(backend/app/services.py)と同じ役割ごとの権限で動き、
// データはこのブラウザのメモリの中だけに置く(再読み込みで見本データに戻る)。
import type { AiLog, Api, AssessSuggestion, Candidate, Department, ExtractItem, Frequency, Member, Org, Proposal, Role, Task, TaskInput } from './api';
import { ApiError } from './errors';

const PER_MONTH: Record<Frequency, number> = { d: 20, w: 4, m: 1, y: 0.25 };
const DEFAULT_DEPARTMENTS = ['経理', '総務', '人事', '営業', '購買', '在庫・物流', '現場業務'];

interface User {
  id: string;
  email: string;
  name: string;
  isConsultant: boolean;
}
interface StoredOrg {
  id: string;
  name: string;
  hourlyRate: number;
  thresholdHours: number;
  thresholdDifficulty: number;
}
type StoredTask = Omit<Task, 'monthlyMinutes'> & { updatedAt: string };

export interface DemoPersona {
  userId: string;
  label: string;
  description: string;
}

const now = () => new Date().toISOString();
const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const wait = () => new Promise((r) => setTimeout(r, 120)); // 通信しているように少し待つ

// ---- 見本データ -----------------------------------------------------------
const ORG_ID = 'a1b2c3d4e5f6';
const users: User[] = [
  { id: 'u-consultant', email: 'consultant@demo.example', name: 'デモ コンサルタント', isConsultant: true },
  { id: 'u-tanaka', email: 'tanaka@demo.example', name: '田中 一郎', isConsultant: false },
  { id: 'u-yamada', email: 'yamada@demo.example', name: '山田 花子', isConsultant: false },
  { id: 'u-sato', email: 'sato@demo.example', name: '佐藤 健', isConsultant: false },
  { id: 'u-suzuki', email: 'suzuki@demo.example', name: '鈴木 美咲', isConsultant: false },
];
const orgs: StoredOrg[] = [
  { id: ORG_ID, name: 'サンプル商事株式会社', hourlyRate: 2000, thresholdHours: 4, thresholdDifficulty: 2.5 },
];
const departments: Record<string, Department[]> = {
  [ORG_ID]: DEFAULT_DEPARTMENTS.map((name, i) => ({ id: `d${i}`.padEnd(12, '0'), name, sortOrder: i })),
};
const dept = (name: string) => departments[ORG_ID].find((d) => d.name === name)!.id;
const members: Record<string, Member[]> = {
  [ORG_ID]: [
    { userId: 'u-consultant', email: 'consultant@demo.example', name: 'デモ コンサルタント', role: 'consultant', departmentId: null },
    { userId: 'u-tanaka', email: 'tanaka@demo.example', name: '田中 一郎', role: 'owner', departmentId: dept('総務') },
    { userId: 'u-yamada', email: 'yamada@demo.example', name: '山田 花子', role: 'staff', departmentId: dept('経理') },
    { userId: 'u-sato', email: 'sato@demo.example', name: '佐藤 健', role: 'staff', departmentId: dept('営業') },
    { userId: 'u-suzuki', email: 'suzuki@demo.example', name: '鈴木 美咲', role: 'staff', departmentId: dept('在庫・物流') },
  ],
};
let seq = 0;
const seed = (
  assigneeId: string,
  deptName: string,
  name: string,
  frequency: Frequency,
  minutesPerTime: number,
  tools: string[],
  painTags: string[],
  memo = '',
  ai = false,
): StoredTask => {
  const at = new Date(Date.now() - (100 - seq++) * 60_000).toISOString();
  return {
    id: newId(),
    name,
    departmentId: dept(deptName),
    assigneeId,
    frequency,
    minutesPerTime,
    tools,
    painTags,
    memo,
    source: ai ? 'ai' : 'manual',
    status: ai ? 'draft' : 'confirmed',
    estimatedFields: ai ? ['frequency', 'minutes_per_time'] : [],
    createdAt: at,
    updatedAt: at,
  };
};
const tasks: Record<string, StoredTask[]> = {
  [ORG_ID]: [
    seed('u-yamada', '経理', '請求書の発行', 'm', 180, ['excel', 'paper'], ['copy', 'wait'], '受注一覧から手で写している'),
    seed('u-yamada', '経理', '入金の確認', 'w', 60, ['excel'], ['copy']),
    seed('u-yamada', '経理', '経費精算のチェック', 'm', 240, ['paper'], ['stamp', 'wait']),
    seed('u-yamada', '経理', '月次の売上集計', 'm', 360, ['excel', 'soft'], ['sum']),
    seed('u-sato', '営業', '受注の入力(FAXの転記)', 'd', 30, ['phone', 'excel'], ['copy']),
    seed('u-sato', '営業', '見積書の作成', 'w', 90, ['excel'], ['search']),
    seed('u-suzuki', '在庫・物流', '在庫数の確認', 'd', 30, ['paper', 'excel'], ['solo', 'sum']),
    seed('u-suzuki', '在庫・物流', '出荷伝票の作成', 'd', 20, ['paper'], ['copy']),
    seed('u-tanaka', '総務', '日報の集計', 'w', 30, ['mail', 'excel'], ['sum']),
    // 第2段階で作る「面談メモからのAI下書き」を先に体験できるように置いておく
    seed('u-yamada', '経理', '取引先台帳の更新', 'm', 60, ['excel'], [], '', true),
    seed('u-yamada', '経理', '交通費の集計', 'm', 120, ['excel', 'paper'], ['sum'], '', true),
  ],
};

// 第3段階:評価(コンサル)とお客様の判断(責任者)の見本。3件は「評価がまだ」のまま残し、AIの評価を試せるようにする
type StoredCandidate = Omit<Candidate, 'taskId'>;
const candidates: Record<string, Record<string, StoredCandidate>> = { [ORG_ID]: {} };
const seedCand = (taskName: string, reduceHours: number, difficulty: number, proposal: string, cost: number | null, decision: Candidate['decision'] = null) => {
  const t = tasks[ORG_ID].find((x) => x.name === taskName)!;
  const at = new Date(Date.now() - 30 * 60_000).toISOString();
  candidates[ORG_ID][t.id] = {
    reduceHours,
    difficulty,
    proposal,
    cost,
    source: 'ai',
    assessedAt: at,
    decision,
    decidedByName: decision ? '田中 一郎' : null,
    decidedByRole: decision ? 'owner' : null,
    decidedAt: decision ? at : null,
  };
};
seedCand('月次の売上集計', 5, 2, '会計ソフトのデータを自動で集計し、グラフ付きの月報にする。', 50000, 'want');
seedCand('受注の入力(FAXの転記)', 7, 4, 'FAXの注文書をAIで読み取り、受注データに取り込む。', 300000, 'want');
seedCand('請求書の発行', 2.5, 2, '受注データから請求書を自動で作り、承認もアプリで回す。', 30000, 'hold');
seedCand('在庫数の確認', 4.5, 4, 'バーコードで入出庫を記録し、在庫を自動で数える。', 500000);
seedCand('経費精算のチェック', 2, 3, 'スマホで領収書を撮って申請し、承認をアプリで回す。', 100000);
seedCand('日報の集計', 1.5, 1, '日報をフォーム入力に変え、自動で一覧にする。', 0);

// 第4段階:保存した提案書の版
const proposals: Record<string, Proposal[]> = { [ORG_ID]: [] };

export const DEMO_PERSONAS: DemoPersona[] = [
  { userId: 'u-yamada', label: '担当者として試す', description: '山田 花子(経理)。スマホで自分の業務を入力する立場' },
  { userId: 'u-tanaka', label: '責任者として試す', description: '田中 一郎(総務)。自社の全員の業務を見て、自動化の候補ごとに「やりたい・保留・対象外」を決める立場' },
  { userId: 'u-consultant', label: 'コンサルタントとして試す', description: '複数の顧客企業を担当し、面談メモの取り込みや、自動化の評価・効果試算を扱う立場' },
];

// ---- AI 抽出の代わり(デモは AI を呼ばず、決まった規則でメモを読む) ------------
const aiLogs: Record<string, AiLog[]> = {};
const interviews = new Set<string>();

function pick<T extends string>(text: string, rules: [RegExp, T][]): T[] {
  return rules.filter(([re]) => re.test(text)).map(([, v]) => v);
}

function demoExtract(note: string, orgId: string): ExtractItem[] {
  const lines = note
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[・\-*]/.test(l))
    .map((l) => l.replace(/^[・\-*]\s*/, ''));
  return lines.slice(0, 30).map((line) => {
    const [head] = line.split(/[::、。(]/);
    const estimated: string[] = [];
    const freq = pick<Frequency>(line, [[/毎日|日次/, 'd'], [/毎週|週に|週1/, 'w'], [/毎月|月に|月1|月次/, 'm'], [/年に|年1|毎年/, 'y']])[0];
    if (!freq) estimated.push('frequency');
    let minutes = 0;
    const hours = line.match(/(\d+(?:\.\d+)?)\s*時間/);
    const mins = line.match(/(\d+)\s*分/);
    if (/半日/.test(line)) minutes = 240;
    else if (hours) minutes = Math.round(Number(hours[1]) * 60);
    else if (mins) minutes = Number(mins[1]);
    if (!minutes) {
      minutes = 60;
      estimated.push('minutes_per_time');
    }
    const dept = departments[orgId].find((d) => line.includes(d.name) || note.split('\n')[0].includes(d.name));
    const member = members[orgId].find((m) => m.role !== 'consultant' && line.includes(m.name.split(' ')[0]))
      ?? members[orgId].find((m) => m.role !== 'consultant' && note.split('\n')[0].includes(m.name.split(' ')[0]));
    return {
      name: (head || line).slice(0, 40),
      departmentId: dept?.id ?? null,
      assigneeId: member?.userId ?? null,
      frequency: freq ?? 'm',
      minutesPerTime: Math.max(5, Math.min(2400, minutes)),
      tools: pick(line, [[/Excel|エクセル/i, 'excel'], [/紙|領収書|申請書/, 'paper'], [/電話|FAX|ファックス/i, 'phone'], [/メール/, 'mail'], [/会計ソフト|ネットバンキング|システム/, 'soft']]),
      painTags: pick(line, [[/転記|写し|写して|二重/, 'copy'], [/押印|ハンコ|判子/, 'stamp'], [/しか分から|一人しか|属人/, 'solo'], [/確認待ち|待ち|止まる/, 'wait'], [/探す|探して/, 'search'], [/集計/, 'sum']]),
      estimatedFields: estimated,
      evidence: line.slice(0, 40),
    };
  });
}

// AI 評価の代わり(デモは AI を呼ばず、困っていること・道具から決まった規則で評価する)
const PROPOSALS: [string, string][] = [
  ['phone', 'FAXや電話の注文をWebフォームやAIの読み取りで受け、手での入力をなくす。'],
  ['copy', '元のデータから自動で取り込み、手での転記をなくす。'],
  ['sum', '集計をExcelの関数や集計ツールで自動にする。'],
  ['stamp', '申請と承認をスマホやPCで完結させ、紙と押印をなくす。'],
  ['wait', '確認の流れをアプリにして、待ち時間と止まっている場所を見えるようにする。'],
  ['search', '資料の置き場所と名前の付け方を決め、すぐ探せるようにする。'],
  ['solo', '手順を記録して共有し、誰でもできるようにする。'],
];
function demoAssess(t: StoredTask): AssessSuggestion {
  const monthly = (t.minutesPerTime * PER_MONTH[t.frequency]) / 60;
  const has = (x: string) => t.painTags.includes(x) || t.tools.includes(x);
  const rate = has('copy') || has('sum') ? 0.6 : t.painTags.length ? 0.4 : 0.25;
  const difficulty = has('phone') ? 4 : has('paper') || has('stamp') ? 3 : 2;
  const proposal = PROPOSALS.find(([k]) => has(k))?.[1] ?? '作業の手順を見直し、まとめて処理する。';
  return { taskId: t.id, reduceHours: Math.min(monthly, Math.round(monthly * rate * 2) / 2), difficulty, proposal };
}

// ---- ログイン中の利用者 -----------------------------------------------------
let currentUserId: string | null = null;
export const demoSignIn = (userId: string) => {
  currentUserId = userId;
};
export const demoSignOut = () => {
  currentUserId = null;
};
export const demoSignedIn = () => currentUserId !== null;

function me(): User {
  const u = users.find((x) => x.id === currentUserId);
  if (!u) throw new ApiError('ログインが必要です。', 401);
  return u;
}

function context(orgId: string) {
  const user = me();
  const member = members[orgId]?.find((m) => m.userId === user.id);
  const org = orgs.find((o) => o.id === orgId);
  if (!member || !org) throw new ApiError('顧客企業が見つかりません。', 404);
  const isManager = member.role !== 'staff';
  const require = (...roles: Role[]) => {
    if (!roles.includes(member.role)) throw new ApiError('この操作を行う権限がありません。', 403);
  };
  return { user, member, org, isManager, require };
}

const orgView = (o: StoredOrg, role: Role): Org => ({ ...o, myRole: role });
const taskView = (t: StoredTask): Task => ({ ...clone(t), monthlyMinutes: t.minutesPerTime * PER_MONTH[t.frequency] });

function findTask(orgId: string, taskId: string) {
  const ctx = context(orgId);
  const t = tasks[orgId].find((x) => x.id === taskId);
  if (!t || (!ctx.isManager && t.assigneeId !== ctx.user.id)) throw new ApiError('業務が見つかりません。', 404);
  return { ctx, t };
}

function checkTask(input: Partial<TaskInput>) {
  if ('name' in input && !input.name?.trim()) throw new ApiError('name を入力してください。', 400);
  if ('minutesPerTime' in input && !(input.minutesPerTime! >= 5 && input.minutesPerTime! <= 2400)) {
    throw new ApiError('minutesPerTime は5〜2400の範囲で指定してください。', 400);
  }
}

function confirmedTask(orgId: string, taskId: string, ...roles: Role[]) {
  context(orgId).require(...roles);
  const t = tasks[orgId].find((x) => x.id === taskId);
  if (!t) throw new ApiError('業務が見つかりません。', 404);
  if (t.status !== 'confirmed') throw new ApiError('担当者が確定していない業務は評価できません。', 400);
  return t;
}

// 本番の API と同じ形にそろえる
export const demoApi: Api = {
  async me() {
    await wait();
    const u = me();
    const memberships = orgs
      .map((o) => ({ o, m: members[o.id]?.find((x) => x.userId === u.id) }))
      .filter((x) => x.m)
      .map(({ o, m }) => ({ orgId: o.id, orgName: o.name, role: m!.role }));
    return { user: { id: u.id, email: u.email, isConsultant: u.isConsultant }, memberships };
  },
  async createOrg(name) {
    await wait();
    const u = me();
    if (!u.isConsultant) throw new ApiError('顧客企業を作成できるのはコンサルタントだけです。', 403);
    if (!name.trim()) throw new ApiError('name を入力してください。', 400);
    const org: StoredOrg = { id: newId(), name: name.trim(), hourlyRate: 2000, thresholdHours: 4, thresholdDifficulty: 2.5 };
    orgs.push(org);
    departments[org.id] = DEFAULT_DEPARTMENTS.map((n, i) => ({ id: newId(), name: n, sortOrder: i }));
    members[org.id] = [{ userId: u.id, email: u.email, name: u.name, role: 'consultant', departmentId: null }];
    tasks[org.id] = [];
    return orgView(org, 'consultant');
  },
  async getOrg(id) {
    await wait();
    const ctx = context(id);
    return orgView(clone(ctx.org), ctx.member.role);
  },
  async updateOrg(id, changes) {
    await wait();
    const ctx = context(id);
    ctx.require('consultant');
    if (changes.thresholdDifficulty !== undefined && (changes.thresholdDifficulty < 1 || changes.thresholdDifficulty > 5)) {
      throw new ApiError('thresholdDifficulty は1〜5の範囲で指定してください。', 400);
    }
    Object.assign(ctx.org, changes);
    const m = members[id].find((x) => x.userId === ctx.user.id)!;
    return orgView(clone(ctx.org), m.role);
  },
  async departments(id) {
    await wait();
    context(id);
    return clone(departments[id]);
  },
  async createDepartment(id, name) {
    await wait();
    const ctx = context(id);
    ctx.require('consultant', 'owner');
    if (departments[id].some((d) => d.name === name)) throw new ApiError('同じ名前の部門があります。', 409);
    const d = { id: newId(), name, sortOrder: departments[id].length };
    departments[id].push(d);
    return clone(d);
  },
  async members(id) {
    await wait();
    const ctx = context(id);
    ctx.require('consultant', 'owner');
    return clone(members[id]);
  },
  async invite(id, input) {
    await wait();
    const ctx = context(id);
    ctx.require('consultant', 'owner');
    const allowed: Role[] = ctx.member.role === 'consultant' ? ['owner', 'staff'] : ['staff'];
    if (!allowed.includes(input.role)) throw new ApiError('role の値が正しくありません。', 400);
    const email = input.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError('メールアドレスの形式が正しくありません。', 400);
    let user = users.find((u) => u.email === email);
    if (!user) {
      user = { id: `u-${newId()}`, email, name: input.name, isConsultant: false };
      users.push(user);
    }
    if (members[id].some((m) => m.userId === user!.id)) throw new ApiError('この利用者はすでに登録されています。', 409);
    const member: Member = { userId: user.id, email, name: input.name, role: input.role, departmentId: input.departmentId };
    members[id].push(member);
    return { member: clone(member), loginUrl: '' };
  },
  async tasks(id, scope) {
    await wait();
    const ctx = context(id);
    const list = tasks[id].filter((t) => (ctx.member.role === 'staff' || scope === 'mine' ? t.assigneeId === ctx.user.id : true));
    return list.map(taskView).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  async createTask(id, input) {
    await wait();
    const ctx = context(id);
    checkTask(input);
    const assigneeId = ctx.isManager
      ? input.assigneeId ?? (ctx.member.role === 'owner' ? ctx.user.id : null)
      : ctx.user.id; // 担当者は自分の業務だけを登録できる
    const t: StoredTask = {
      id: newId(),
      name: input.name.trim(),
      departmentId: input.departmentId === undefined ? ctx.member.departmentId : input.departmentId,
      assigneeId,
      frequency: input.frequency,
      minutesPerTime: input.minutesPerTime,
      tools: [...input.tools],
      painTags: [...input.painTags],
      memo: input.memo ?? '',
      source: 'manual',
      status: input.status ?? 'confirmed',
      estimatedFields: [],
      createdAt: now(),
      updatedAt: now(),
    };
    tasks[id].push(t);
    return taskView(t);
  },
  async updateTask(id, taskId, input) {
    await wait();
    const { ctx, t } = findTask(id, taskId);
    checkTask(input);
    if ('assigneeId' in input && !ctx.isManager) throw new ApiError('担当者は変更できません。', 403);
    const backendName: Record<string, string> = { minutesPerTime: 'minutes_per_time', painTags: 'pain_tags', departmentId: 'department_id' };
    const edited = Object.keys(input).map((k) => backendName[k] ?? k);
    t.estimatedFields = t.estimatedFields.filter((f) => !edited.includes(f)); // 人が直した項目は「推定」の印を外す
    Object.assign(t, clone(input), { updatedAt: now() });
    return taskView(t);
  },
  async aiStatus() {
    await wait();
    return { enabled: true, provider: 'demo', model: 'デモ用の簡易ルール(AIは呼びません)', region: '-' };
  },
  async extract(id, note) {
    await wait();
    const ctx = context(id);
    ctx.require('consultant');
    if (note.trim().length < 20) throw new ApiError('面談メモは20文字以上で入力してください。', 400);
    const items = demoExtract(note, id);
    const interviewId = newId();
    interviews.add(interviewId);
    (aiLogs[id] ??= []).unshift({ sentAt: now(), provider: 'demo', model: 'デモ用の簡易ルール', chars: note.trim().length, items: items.length, status: 'ok', kind: 'extract' });
    return { interviewId, provider: 'demo', model: 'デモ用の簡易ルール', items };
  },
  async createAiDrafts(id, interviewId, items) {
    await wait();
    const ctx = context(id);
    ctx.require('consultant');
    if (!interviews.has(interviewId)) throw new ApiError('面談メモが見つかりません。', 400);
    if (!items.length) throw new ApiError('登録する業務を選んでください。', 400);
    return items.map((item) => {
      checkTask(item);
      const t: StoredTask = {
        id: newId(),
        name: item.name.trim(),
        departmentId: item.departmentId,
        assigneeId: item.assigneeId,
        frequency: item.frequency,
        minutesPerTime: item.minutesPerTime,
        tools: [...item.tools],
        painTags: [...item.painTags],
        memo: item.memo,
        source: 'ai',
        status: 'draft',
        estimatedFields: item.estimatedFields.filter((f) => f === 'frequency' || f === 'minutes_per_time'),
        createdAt: now(),
        updatedAt: now(),
      };
      tasks[id].push(t);
      return taskView(t);
    });
  },
  async aiLogs(id) {
    await wait();
    context(id).require('consultant', 'owner');
    return clone(aiLogs[id] ?? []);
  },
  async candidates(id) {
    await wait();
    context(id).require('consultant', 'owner');
    const cands = (candidates[id] ??= {});
    return tasks[id]
      .filter((t) => t.status === 'confirmed')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((t) => ({ task: taskView(t), candidate: cands[t.id] ? { taskId: t.id, ...clone(cands[t.id]) } : null }));
  },
  async assessCandidate(id, taskId, input) {
    await wait();
    const t = confirmedTask(id, taskId, 'consultant');
    const monthly = (t.minutesPerTime * PER_MONTH[t.frequency]) / 60;
    if (!(input.reduceHours >= 0 && input.reduceHours <= monthly + 1e-9)) {
      throw new ApiError(`減らせる時間は、今の手間(月${monthly}時間)以下にしてください。`, 400);
    }
    if (!Number.isInteger(input.difficulty) || input.difficulty < 1 || input.difficulty > 5) {
      throw new ApiError('difficulty は1〜5の整数で指定してください。', 400);
    }
    const cands = (candidates[id] ??= {});
    const prev = cands[taskId];
    cands[taskId] = {
      reduceHours: input.reduceHours,
      difficulty: input.difficulty,
      proposal: input.proposal.trim(),
      cost: input.cost,
      source: input.fromAi ? 'ai' : 'manual',
      assessedAt: now(),
      decision: prev?.decision ?? null,
      decidedByName: prev?.decidedByName ?? null,
      decidedByRole: prev?.decidedByRole ?? null,
      decidedAt: prev?.decidedAt ?? null,
    };
    return { taskId, ...clone(cands[taskId]) };
  },
  async decideCandidate(id, taskId, decision) {
    await wait();
    confirmedTask(id, taskId, 'consultant', 'owner');
    const ctx = context(id);
    const c = candidates[id]?.[taskId];
    if (!c) throw new ApiError('先に、コンサルタントが減らせる時間と難しさを評価してください。', 400);
    Object.assign(
      c,
      decision
        ? { decision, decidedByName: ctx.member.name, decidedByRole: ctx.member.role, decidedAt: now() }
        : { decision: null, decidedByName: null, decidedByRole: null, decidedAt: null },
    );
    return { taskId, ...clone(c) };
  },
  async proposals(id) {
    await wait();
    context(id).require('consultant', 'owner');
    return [...(proposals[id] ?? [])]
      .sort((a, b) => b.version - a.version)
      .map(({ version, title, createdAt, createdByName }) => ({ version, title, createdAt, createdByName }));
  },
  async proposal(id, version) {
    await wait();
    context(id).require('consultant', 'owner');
    const p = (proposals[id] ?? []).find((x) => x.version === version);
    if (!p) throw new ApiError('提案書が見つかりません。', 404);
    return clone(p);
  },
  async saveProposal(id, doc) {
    await wait();
    const ctx = context(id);
    ctx.require('consultant');
    if (!doc.items.length) throw new ApiError('提案書に載せる業務がありません。', 400);
    if (!doc.title.trim() || !doc.recipient.trim()) throw new ApiError('表題と宛名を入力してください。', 400);
    const list = (proposals[id] ??= []);
    const saved: Proposal = {
      ...clone(doc),
      version: list.reduce((m, p) => Math.max(m, p.version), 0) + 1,
      createdAt: now(),
      createdByName: ctx.member.name,
    };
    list.push(saved);
    return clone(saved);
  },
  async suggestAssessments(id, taskIds) {
    await wait();
    if (!taskIds.length) throw new ApiError('評価する業務を選んでください。', 400);
    if (taskIds.length > 30) throw new ApiError('一度にAIへ送れるのは30件までです。', 400);
    const list = taskIds.map((tid) => confirmedTask(id, tid, 'consultant'));
    const items = list.map(demoAssess);
    const chars = JSON.stringify(list.map((t) => [t.name, t.frequency, t.minutesPerTime, t.tools, t.painTags])).length;
    (aiLogs[id] ??= []).unshift({ sentAt: now(), provider: 'demo', model: 'デモ用の簡易ルール', chars, items: items.length, status: 'ok', kind: 'assess' });
    return { provider: 'demo', model: 'デモ用の簡易ルール', items };
  },
  async deleteTask(id, taskId) {
    await wait();
    findTask(id, taskId);
    tasks[id] = tasks[id].filter((x) => x.id !== taskId);
    delete candidates[id]?.[taskId];
  },
};
