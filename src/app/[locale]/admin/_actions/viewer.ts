import { headers } from 'next/headers';
import { db } from '@/db/client';
import { getViewer, type Viewer } from '@/modules/identity';

export async function readActionViewer(): Promise<Viewer | null> {
  const headerList = await headers();
  return getViewer(db(), headerList);
}
