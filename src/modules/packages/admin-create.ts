import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { getPgErrorCode } from '@/db/error';
import { isPgId } from '@/db/int4';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import { loadAdminPackageRowById } from './admin-queries';
import { PackageRollbackError, recordPackageAudit } from './admin-shared';
import {
  PACKAGE_DISCOUNT_BPS_MAX,
  PACKAGE_DISCOUNT_BPS_MIN,
  type CreatePackageInput,
  type PackageAdminError,
  type PackageAdminRow,
} from './types';

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,100}$/;
const DEMO_SLUG_PREFIX = 'demo-';
const MAX_SLUG_LEN = 101;

function resolvePackageSlug(
  rawSlug: string,
  isDemo: boolean,
): { ok: true; slug: string } | { ok: false; error: 'INVALID_INPUT' | 'RESERVED_DEMO_SLUG' } {
  const trimmed = rawSlug.trim();
  if (!SLUG_RE.test(trimmed)) return { ok: false, error: 'INVALID_INPUT' };
  if (isDemo) {
    const slug = trimmed.startsWith(DEMO_SLUG_PREFIX) ? trimmed : `${DEMO_SLUG_PREFIX}${trimmed}`;
    if (slug.length > MAX_SLUG_LEN || !SLUG_RE.test(slug)) {
      return { ok: false, error: 'INVALID_INPUT' };
    }
    return { ok: true, slug };
  }
  if (trimmed.startsWith(DEMO_SLUG_PREFIX)) {
    return { ok: false, error: 'RESERVED_DEMO_SLUG' };
  }
  return { ok: true, slug: trimmed };
}

function validCreateInput(input: CreatePackageInput): boolean {
  if (!isPgId(input.venueId)) return false;
  if (!input.nameEn.trim() || !input.nameJa.trim() || !input.nameVi.trim()) return false;
  return (
    Number.isInteger(input.discountBps) &&
    input.discountBps >= PACKAGE_DISCOUNT_BPS_MIN &&
    input.discountBps <= PACKAGE_DISCOUNT_BPS_MAX
  );
}

async function runCreatePackageTx(
  tdb: Db,
  actor: Viewer | null,
  input: CreatePackageInput,
): Promise<number> {
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new PackageRollbackError(auth.error);
  if (checkDemoAdminAction(auth.value, 'createPackageAction') !== 'ALLOW') {
    throw new PackageRollbackError('DEMO_READ_ONLY');
  }
  const slugResult = resolvePackageSlug(input.slug, auth.value.isDemo === true);
  if (!slugResult.ok) throw new PackageRollbackError(slugResult.error);
  const slug = slugResult.slug;
  const [venue] = await queryRows<{ id: number; has_reserved: boolean }>(
    tdb,
    sql`
      SELECT v.id, EXISTS (
        SELECT 1 FROM stands st WHERE st.venue_id = v.id AND st.kind = 'reserved'
      ) AS has_reserved
      FROM venues v WHERE v.id = ${input.venueId} FOR SHARE
    `,
  );
  if (!venue || !venue.has_reserved) throw new PackageRollbackError('INVALID_INPUT');

  const [inserted] = await queryRows<{ id: number }>(
    tdb,
    sql`
      INSERT INTO packages (
        slug, venue_id, name_en, name_ja, name_vi,
        description_en, description_ja, description_vi,
        discount_bps, is_demo
      ) VALUES (
        ${slug}, ${input.venueId}, ${input.nameEn.trim()}, ${input.nameJa.trim()}, ${input.nameVi.trim()},
        ${(input.descriptionEn ?? '').trim()}, ${(input.descriptionJa ?? '').trim()}, ${(input.descriptionVi ?? '').trim()},
        ${input.discountBps}, ${auth.value.isDemo === true}
      ) RETURNING id
    `,
  );
  const pkgId = Number(inserted!.id);
  await recordPackageAudit(tdb, {
    actorId: auth.value.id,
    action: 'package.create',
    packageId: pkgId,
    before: null,
    after: { slug, venueId: input.venueId, discountBps: input.discountBps, isDemo: auth.value.isDemo === true },
  });
  return pkgId;
}

export async function createPackage(
  db: Db,
  actor: Viewer | null,
  input: CreatePackageInput,
): Promise<Result<PackageAdminRow, PackageAdminError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!validCreateInput(input)) return { ok: false, error: 'INVALID_INPUT' };
  const preSlug = resolvePackageSlug(input.slug, preAuth.value.isDemo === true);
  if (!preSlug.ok) return preSlug;

  try {
    const id = await db.transaction((tx) => runCreatePackageTx(tx as unknown as Db, actor, input));
    const row = await loadAdminPackageRowById(db, id);
    return { ok: true, value: row! };
  } catch (err) {
    if (err instanceof PackageRollbackError) return { ok: false, error: err.code };
    if (getPgErrorCode(err) === '23505') return { ok: false, error: 'SLUG_TAKEN' };
    throw err;
  }
}
