// 提案書の下書きづくりと集計(第4段階)。下書きは「やりたい」を選んだ業務から作る。
import type { CandidateRow, Member, Org, ProposalDoc, ProposalItem } from './api';
import { painLabel } from './labels';
import { ZONES, assess, formatPayback, hours, yen, type Zone } from './priority';

const ZONE_ORDER: Zone[] = ['now', 'plan', 'side', 'skip'];
const PHASE_TEXT: Record<Zone, string> = {
  now: '導入が易しく、効果の大きい業務です。費用を抑えて、すぐに始めます。',
  plan: '効果は大きい一方で、準備が必要な業務です。具体的な方法と費用を見積もったうえで、段階的に導入します。',
  side: '効果は小さいものの、導入が易しい業務です。ほかの取り組みとあわせて進めます。',
  skip: '効果に比べて導入の手間が大きい業務です。ほかの取り組みが進んでから、改めて検討します。',
};

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** 「やりたい」の業務を、区分の順(すぐやる→計画して取り組む→…)、おすすめ順に並べて提案書の項目にする */
export function itemsFrom(rows: CandidateRow[], org: Org, deptName: (id: string | null) => string): ProposalItem[] {
  return assess(rows, org)
    .filter((a) => a.cand.decision === 'want')
    .sort((a, b) => ZONE_ORDER.indexOf(a.zone) - ZONE_ORDER.indexOf(b.zone) || b.score - a.score)
    .map((a) => ({
      taskId: a.row.task.id,
      name: a.row.task.name,
      department: a.row.task.departmentId ? deptName(a.row.task.departmentId) : '',
      monthlyHours: Math.round(a.monthlyHours * 10) / 10,
      reduceHours: a.reduce,
      difficulty: a.cand.difficulty,
      zone: a.zone,
      proposal: a.cand.proposal,
      cost: a.cand.cost,
    }));
}

export function planText(items: ProposalItem[]): string {
  const phases = ZONE_ORDER.filter((z) => items.some((i) => i.zone === z));
  const names = (z: Zone) => items.filter((i) => i.zone === z).map((i) => i.name).join('、');
  const heads = ['第1期', '第2期', '第3期', '第4期'];
  return phases.map((z, i) => `${heads[i]}(${ZONES[z].label}):${names(z)}\n${PHASE_TEXT[z]}`).join('\n\n');
}

export function buildDraft(rows: CandidateRow[], org: Org, members: Member[], authorId: string, deptName: (id: string | null) => string): ProposalDoc {
  const tasks = rows.map((r) => r.task);
  const totalHours = tasks.reduce((s, t) => s + t.monthlyMinutes, 0) / 60;
  const people = new Set(tasks.map((t) => t.assigneeId).filter(Boolean)).size;
  const pains = new Map<string, number>();
  tasks.forEach((t) => t.painTags.forEach((p) => pains.set(p, (pains.get(p) ?? 0) + 1)));
  const top = [...pains.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const items = itemsFrom(rows, org, deptName);
  const author = members.find((m) => m.userId === authorId)?.name ?? '';

  return {
    title: '業務改善のご提案',
    recipient: `${org.name} 御中`,
    author,
    issuedOn: localToday(),
    hourlyRate: org.hourlyRate,
    intro:
      `本書は、${org.name}様で行った業務の棚卸しの結果をもとに、自動化・デジタル化に取り組む業務と、その効果・進め方をご提案するものです。\n` +
      '担当者の皆さまに入力いただいた業務の内容と、面談でうかがったお話をもとにまとめています。',
    current:
      `棚卸しした業務は${tasks.length}件${people ? `(担当者${people}名)` : ''}で、合計すると月に約${hours(totalHours)}でした。` +
      (top.length
        ? `\n特に多かった困りごとは、${top.map(([p, n]) => `「${painLabel(p)}」(${n}件)`).join('、')}です。こうした作業は、手順やツールを見直すことで減らせる見込みがあります。`
        : ''),
    plan: planText(items),
    closing:
      '上記の進め方は、効果と導入の難しさをもとにした目安です。ご検討のうえ、取り組む順番や時期について、お打ち合わせの機会をいただけますと幸いです。',
    items,
  };
}

/** 最新の評価を取り込む。直した改善案の文は残し、数値と対象の業務は今の評価に合わせる */
export function refreshItems(doc: ProposalDoc, fresh: ProposalItem[]): ProposalDoc {
  const edited = new Map(doc.items.map((i) => [i.taskId, i.proposal]));
  return { ...doc, items: fresh.map((i) => ({ ...i, proposal: edited.get(i.taskId) ?? i.proposal })) };
}

export interface ProposalTotals {
  count: number;
  reduce: number;
  annualYen: number;
  cost: number;
  missingCost: number;
  payback: string;
}

export function proposalTotals(doc: Pick<ProposalDoc, 'items' | 'hourlyRate'>): ProposalTotals {
  const reduce = doc.items.reduce((s, i) => s + i.reduceHours, 0);
  const withCost = doc.items.filter((i) => i.cost !== null);
  const cost = withCost.reduce((s, i) => s + (i.cost ?? 0), 0);
  const costMonthly = withCost.reduce((s, i) => s + i.reduceHours * doc.hourlyRate, 0);
  return {
    count: doc.items.length,
    reduce,
    annualYen: reduce * 12 * doc.hourlyRate,
    cost,
    missingCost: doc.items.length - withCost.length,
    payback: formatPayback(withCost.length === 0 ? null : costMonthly > 0 ? cost / costMonthly : Infinity),
  };
}

export const itemAnnual = (i: ProposalItem, rate: number) => yen(i.reduceHours * 12 * rate);
export const itemPayback = (i: ProposalItem, rate: number) =>
  formatPayback(i.cost === null ? null : i.reduceHours > 0 ? i.cost / (i.reduceHours * rate) : Infinity);
