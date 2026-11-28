import type { Frequency, Role } from './api';

// 汎用テンプレート(設計書と backend/app/validation.py と同じ並び)
export const FREQUENCIES: { id: Frequency; label: string; perMonth: number }[] = [
  { id: 'd', label: '毎日', perMonth: 20 },
  { id: 'w', label: '毎週', perMonth: 4 },
  { id: 'm', label: '毎月', perMonth: 1 },
  { id: 'y', label: '年に数回', perMonth: 0.25 },
];
export const TOOLS = [
  { id: 'excel', label: 'Excel' },
  { id: 'paper', label: '紙' },
  { id: 'phone', label: '電話・FAX' },
  { id: 'mail', label: 'メール' },
  { id: 'soft', label: '会計ソフト' },
  { id: 'other', label: 'その他' },
];
export const PAIN_TAGS = [
  { id: 'copy', label: '転記・二重入力' },
  { id: 'stamp', label: '紙・押印' },
  { id: 'solo', label: '自分しか分からない' },
  { id: 'wait', label: '確認待ち' },
  { id: 'search', label: '探す時間' },
  { id: 'sum', label: '集計作業' },
];
export const ROLE_LABELS: Record<Role, string> = {
  consultant: 'コンサルタント',
  owner: '責任者',
  staff: '担当者',
};

const labelOf = (list: { id: string; label: string }[], id: string) => list.find((x) => x.id === id)?.label ?? id;
export const toolLabel = (id: string) => labelOf(TOOLS, id);
export const painLabel = (id: string) => labelOf(PAIN_TAGS, id);
export const freqLabel = (id: string) => FREQUENCIES.find((f) => f.id === id)?.label ?? id;

/** 分を「3時間」「30分」「1.5時間」の形にする */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)}分`;
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)}時間`;
}
