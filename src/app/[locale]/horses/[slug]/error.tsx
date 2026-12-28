'use client';

import { CatalogError } from '@/ui/courses';

export default function HorseDetailError({ reset }: { error: Error; reset: () => void }) {
  return <CatalogError reset={reset} />;
}
