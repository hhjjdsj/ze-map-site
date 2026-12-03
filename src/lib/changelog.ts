/**
 * 创意工坊改动说明（data/workshop-changelog/<workshopId>.json）。
 * 数据由 scripts/ops/sync-changelogs.mjs 抓取；页面只读，不请求 Steam。
 */
const modules = import.meta.glob('../../data/workshop-changelog/*.json', { eager: true }) as Record<string, any>;

export interface ChangelogEntry {
  date: string;
  iso: string | null;
  author: string;
  text: string;
}

export function changelogFor(workshopId?: string | number | null): ChangelogEntry[] {
  if (!workshopId) return [];
  const key = String(workshopId);
  const mod = modules[`../../data/workshop-changelog/${key}.json`];
  const value = mod?.default ?? mod;
  return Array.isArray(value?.entries) ? value.entries : [];
}
