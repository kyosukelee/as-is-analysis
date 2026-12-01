// 優先順位と効果の計算(設計書「計算ロジック」)。保存はせず、画面を開くたびに計算する。
import type { Candidate, CandidateRow, Decision, Org } from './api';

export type Zone = 'now' | 'plan' | 'side' | 'skip';
export const ZONES: Record<Zone, { label: string; note: string }> = {
  now: { label: 'すぐやる', note: '効果が大きく、導入が易しい' },
  plan: { label: '計画して取り組む', note: '効果は大きいが、導入に手間がかかる' },
  side: { label: 'ついでにやる', note: '効果は小さいが、導入が易しい' },
  skip: { label: '見送り候補', note: '効果が小さく、導入も難しい' },
};
export const DECISIONS: { id: Decision; label: string }[] = [
  { id: 'want', label: 'やりたい' },
  { id: 'hold', label: '保留' },
  { id: 'out', label: '対象外' },
];
export const decisionLabel = (d: Decision | null) => DECISIONS.find((x) => x.id === d)?.label ?? '未回答';

export const DIFFICULTY_GUIDE = [
  { value: 1, label: '設定や使い方の見直しで済む' },
  { value: 2, label: 'Excelの工夫や無料ツールで済む' },
  { value: 3, label: 'クラウドサービスやRPAの導入が必要' },
  { value: 4, label: '複数の部門やソフトにまたがる変更が必要' },
  { value: 5, label: '専用のシステム開発が必要' },
];
/** 1〜5点を「易しい・ふつう・難しい」で表示する(設計書「汎用テンプレート」) */
export const difficultyLabel = (d: number) => (d <= 2 ? '易しい' : d === 3 ? 'ふつう' : '難しい');

export interface Assessed {
  row: CandidateRow;
  cand: Candidate;
  monthlyHours: number;
  reduce: number; // 今の手間を超えないように抑えた値
  zone: Zone;
  annualYen: number;
  monthlyYen: number;
  paybackMonths: number | null;
  score: number;
}

export function zoneOf(reduce: number, difficulty: number, org: Pick<Org, 'thresholdHours' | 'thresholdDifficulty'>): Zone {
  const big = reduce >= org.thresholdHours;
  const easy = difficulty <= org.thresholdDifficulty;
  return big ? (easy ? 'now' : 'plan') : easy ? 'side' : 'skip';
}

export function assess(rows: CandidateRow[], org: Org): Assessed[] {
  return rows
    .filter((r): r is CandidateRow & { candidate: Candidate } => r.candidate !== null)
    .map((row) => {
      const cand = row.candidate;
      const monthlyHours = row.task.monthlyMinutes / 60;
      const reduce = Math.min(cand.reduceHours, monthlyHours);
      const monthlyYen = reduce * org.hourlyRate;
      return {
        row,
        cand,
        monthlyHours,
        reduce,
        zone: zoneOf(reduce, cand.difficulty, org),
        monthlyYen,
        annualYen: monthlyYen * 12,
        paybackMonths: cand.cost === null ? null : monthlyYen > 0 ? cand.cost / monthlyYen : Infinity,
        score: reduce / cand.difficulty,
      };
    });
}

/** おすすめ順 = 減らせる時間 ÷ 難しさ の大きい順 */
export const ranked = (items: Assessed[]) => [...items].sort((a, b) => b.score - a.score || b.reduce - a.reduce);

export const yen = (n: number) => `${Math.round(n).toLocaleString('ja-JP')}円`;
export const hours = (n: number) => `${Math.round(n * 10) / 10}時間`;
export function formatPayback(months: number | null): string {
  if (months === null) return '—';
  if (!Number.isFinite(months)) return '回収できない';
  if (months === 0) return '費用なし';
  if (months < 1) return '1か月以内';
  if (months < 24) return `約${Math.ceil(months)}か月`;
  return `約${Math.round((months / 12) * 10) / 10}年`;
}
