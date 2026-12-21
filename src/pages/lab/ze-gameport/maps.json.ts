import type { APIRoute } from 'astro';
import { getMaps } from '../../../lib/maps';
import { cardCover } from '../../../lib/cover-thumbs';
import { galleryFor } from '../../../lib/gallery';

const cleanTitle = (value: string) =>
  String(value ?? '')
    .replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export const GET: APIRoute = async () => {
  const maps = await getMaps();
  const rows = maps.map((map) => {
    const shot = galleryFor(map.id).find((image) => image.kind === 'user');
    return {
      id: map.id,
      title: cleanTitle(map.data.title),
      titleEn: map.data.titleEn,
      cover: cardCover(map.data.cover) ?? '',
      art: shot?.src ?? cardCover(map.data.cover) ?? '',
      difficulty: map.data.difficulty,
      stages: Number(map.data.stages || 0),
      entityCount: Number(map.data.entityCount || 0),
      subs: Number(map.data.workshopSubs || 0),
      lastUpdated: map.data.lastUpdated ?? '',
      tags: map.data.tags ?? [],
    };
  });
  return new Response(JSON.stringify({ generatedAt: new Date().toISOString(), count: rows.length, maps: rows }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
