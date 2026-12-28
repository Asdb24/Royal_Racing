'use client';

import { CatalogError } from '@/ui/courses';

export default function JockeyDetailError({ reset }: { error: Error; reset: () => void }) {
  return <CatalogError reset={reset} />;
}
