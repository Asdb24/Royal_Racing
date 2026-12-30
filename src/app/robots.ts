import type { MetadataRoute } from 'next';
import { env } from '@/env';
import { buildRobotsConfig } from '@/lib/seo/robots';

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return buildRobotsConfig(env().SITE_URL);
}
