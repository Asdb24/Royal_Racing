import { formatFieldIssue, formatVenueTransitionIssue } from '@/lib/admin-content-errors';
import type { ContentMutationError } from '@/modules/admin';
import { isAdminAuthError } from './form-support';
import { makeAdminError, type AdminActionState, type AdminFieldError, type StaleValueItem } from './types';

type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface ContentErrorText {
  shared: (key: 'unauthenticated' | 'unauthorized' | 'demoReadOnly') => string;
  /** Messages of `admin.content`. */
  content: Translate;
}

/** Turns a refused change of a racecourse, event, horse or jockey into what its form shows. */
export function contentErrorState<T>(
  prev: AdminActionState,
  error: ContentMutationError<T> | 'DEMO_READ_ONLY',
  prefix: 'venue' | 'event' | 'horse' | 'jockey',
  values: Record<string, string>,
  text: ContentErrorText,
  formatLatest: (row: T, content: Translate) => StaleValueItem[],
): AdminActionState {
  const { shared, content } = text;
  const refuse = (items: AdminFieldError[]) => makeAdminError(prev, items, { values });
  // The label travels with the error, so the summary names the field without JavaScript too.
  const onField = (key: string, message: string): AdminFieldError => ({
    fieldId: `${prefix}-${key}`,
    fieldLabel: content(`fields.${key}`),
    message,
  });

  if (isAdminAuthError(error)) {
    const key =
      error === 'UNAUTHENTICATED'
        ? 'unauthenticated'
        : error === 'DEMO_READ_ONLY'
          ? 'demoReadOnly'
          : 'unauthorized';
    return refuse([{ message: shared(key) }]);
  }
  if (error === 'NOT_FOUND') return refuse([{ message: content('errors.NOT_FOUND') }]);
  if (error === 'DUPLICATE_SLUG') return refuse([onField('slug', content('errors.DUPLICATE_SLUG'))]);
  if (error === 'DUPLICATE_EVENT') return refuse([onField('title_en', content('errors.DUPLICATE_EVENT'))]);
  if (error.code === 'STALE') {
    return makeAdminError(
      prev,
      [{ fieldId: 'stale-conflict-heading', message: content('errors.STALE') }],
      { values, stale: true, latestValues: formatLatest(error.current, content) },
    );
  }
  if (error.code === 'TRANSITION_BLOCKED') {
    return refuse(error.reasons.map((issue) => ({ message: formatVenueTransitionIssue(issue, content) })));
  }
  return refuse(
    Object.entries(error.fields).map(([key, issue]) => {
      const message = formatFieldIssue(issue, content);
      if (key === '_form') return { message };
      if (key === 'venue_slug') return { fieldLabel: content('fields.venue_slug'), message };
      return onField(key, message);
    }),
  );
}
