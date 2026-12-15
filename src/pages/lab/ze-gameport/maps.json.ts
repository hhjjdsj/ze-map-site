import type { APIRoute } from 'astro';
import { getMaps } from '../../../lib/maps';

const cleanTitle = (value: string) =>
  String(value ?? '')
    .replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const diffClass = (value: string) =>
  ({
    入门: 'd-easy',
    简单: 'd-easy',
    普通: 'd-normal',
    困难: 'd-hard',
    火星: 'd-mars',
    入土: 'd-hell',
  })[String(value)] ?? 'd-normal';

export const GET: APIRoute = async () => {
  const maps = await getMaps();
  const rows = maps.map((map) => ({
    id: map.id,
    title: cleanTitle(map.data.title),
    titleEn: map.data.titleEn,
    cover: map.data.cover ?? '',
    difficulty: map.data.difficulty,
    diffClass: diffClass(map.data.difficulty),
    stages: Number(map.data.stages || 0),
    entityCount: Number(map.data.entityCount || 0),
    subs: Number(map.data.workshopSubs || 0),
    lastUpdated: map.data.lastUpdated ?? '',
    tags: map.data.tags ?? [],
    entitySlug: map.data.entitySlug ?? '',
    stub: Boolean(map.data.stub),
    author: map.data.author ?? map.data.uploader ?? '',
  }));
  return new Response(JSON.stringify({ generatedAt: new Date().toISOString(), count: rows.length, maps: rows }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
