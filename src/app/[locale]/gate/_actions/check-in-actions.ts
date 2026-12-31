'use server';

import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';
import { db } from '@/db/client';
import { checkIn, getGateRaceDayStats } from '@/modules/gate';
import { getViewer } from '@/modules/identity';
import type { GateActionState } from '@/ui/gate';

function readFormString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function parsePositiveInt(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  const num = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(num) && num >= 1 ? num : 0;
}

async function loadFreshStats(
  viewer: NonNullable<Awaited<ReturnType<typeof getViewer>>>,
  slug: string,
  fallback: GateActionState['stats'],
): Promise<GateActionState['stats']> {
  if (!slug) return fallback;
  const statsRes = await getGateRaceDayStats(db(), viewer, slug);
  return statsRes.ok ? statsRes.value : fallback;
}

export async function checkInTicketAction(
  prev: GateActionState,
  formData: FormData,
): Promise<GateActionState> {
  const nextSeq = prev.seq + 1;
  const nextScanId = randomUUID();
  const raceDayId = parsePositiveInt(readFormString(formData, 'raceDayId'));
  const slug = readFormString(formData, 'slug').trim();
  const gate = readFormString(formData, 'gate');
  const code = readFormString(formData, 'code');
  const rawScanId = readFormString(formData, 'scanId').trim();
  const scanId = rawScanId.length > 0 ? rawScanId : undefined;
  const base = { nextScanId, lastSubmittedCode: code, lastScanId: rawScanId, seq: nextSeq };

  const viewer = await getViewer(db(), await headers());
  if (!viewer) {
    return { status: 'error', outcome: null, authError: 'UNAUTHENTICATED', stats: prev.stats, ...base };
  }

  const res = await checkIn(db(), { code, raceDayId, gate, staffId: viewer.id, scanId });
  if (!res.ok) {
    const denied =
      res.error === 'UNAUTHENTICATED' ||
      res.error === 'FORBIDDEN' ||
      res.error === 'REAL_TICKET_FORBIDDEN' ||
      res.error === 'GATE_NOT_OPEN' ||
      res.error === 'RACE_DAY_NOT_FOUND' ||
      res.error === 'RATE_LIMITED';
    const stats = denied ? prev.stats : await loadFreshStats(viewer, slug, prev.stats);
    const rateLimited = res.error === 'RATE_LIMITED';
    return {
      status: 'error',
      outcome: null,
      authError: res.error,
      retryAfterSeconds: rateLimited ? res.retryAfterSeconds : null,
      stats,
      ...base,
      nextScanId: rateLimited && rawScanId.length > 0 ? rawScanId : nextScanId,
    };
  }

  const stats = await loadFreshStats(viewer, slug, prev.stats);
  return { status: 'result', outcome: res.value, authError: null, retryAfterSeconds: null, stats, ...base };
}
