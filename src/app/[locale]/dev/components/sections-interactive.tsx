import { EmptyState } from '@/ui/empty-state';
import { FilterForm } from '@/ui/filter-form';
import { Pagination } from '@/ui/pagination';
import { SourceLink } from '@/ui/source-link';
import { Term } from '@/ui/term';
import type { ShowcaseCopy } from './showcase-copy';

export function InteractiveSections({
  copy,
  searchParams,
}: {
  copy: ShowcaseCopy;
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const country = typeof searchParams.country === 'string' ? searchParams.country : '';
  const grade = typeof searchParams.grade === 'string' ? searchParams.grade : '';
  const q = typeof searchParams.q === 'string' ? searchParams.q : '';
  const legend = searchParams.legend === '1';
  const hasFilters = Boolean(country || grade || q || legend);

  return (
    <>
      <section aria-labelledby="sec-term" className="mt-12 border-t border-rule pt-8">
        <h2 id="sec-term" className="text-[1.6rem] font-semibold text-ink">
          {copy.termHeading}
        </h2>
        <p className="rr-prose mt-4 text-ink">
          {copy.termSampleBefore}
          <Term term="g1" />
          {copy.termSampleMid1}
          <Term term="turf" />
          {copy.termSampleMid2}
          <Term term="furlong" />
          {copy.termSampleEnd}
          <Term term="listed" />.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Term term="dirt" />
          <Term term="jump" />
          <Term term="handicap" />
          <Term term="direction" />
          <Term term="seating" />
          <Term term="draw" />
          <Term term="photoFinish" />
        </div>
      </section>

      <section aria-labelledby="sec-filter" className="mt-12 border-t border-rule pt-8">
        <h2 id="sec-filter" className="text-[1.6rem] font-semibold text-ink">
          {copy.filterHeading}
        </h2>
        <FilterForm
          action="/dev/components"
          className="mt-5"
          hasActiveFilters={hasFilters}
          fields={[
            {
              kind: 'select',
              name: 'country',
              label: copy.filterCountry,
              value: country,
              options: [
                { value: 'US', label: copy.filterUs },
                { value: 'JP', label: copy.filterJp },
              ],
            },
            {
              kind: 'select',
              name: 'grade',
              label: copy.filterGrade,
              value: grade,
              options: [
                { value: 'G1', label: 'G1' },
                { value: 'G2', label: 'G2' },
                { value: 'G3', label: 'G3' },
                { value: 'L', label: 'Listed' },
              ],
            },
            {
              kind: 'search',
              name: 'q',
              label: copy.filterSearch,
              value: q,
              placeholder: copy.filterSearchPlaceholder,
            },
            {
              kind: 'checkbox',
              name: 'legend',
              label: copy.filterLegendOnly,
              checked: legend,
            },
          ]}
        />
      </section>

      <section aria-labelledby="sec-pagination" className="mt-12 border-t border-rule pt-8">
        <h2 id="sec-pagination" className="text-[1.6rem] font-semibold text-ink">
          {copy.paginationHeading}
        </h2>
        <div className="mt-5 space-y-6">
          <div>
            <p className="mb-2 text-sm text-muted">{copy.paginationFirst}</p>
            <Pagination pathname="/dev/components" page={1} pages={20} searchParams={{ country: 'JP' }} label={copy.paginationFirst} />
          </div>
          <div>
            <p className="mb-2 text-sm text-muted">{copy.paginationMid}</p>
            <Pagination pathname="/dev/components" page={10} pages={20} searchParams={{ country: 'JP', grade: 'G1' }} label={copy.paginationMid} />
          </div>
          <div>
            <p className="mb-2 text-sm text-muted">{copy.paginationLast}</p>
            <Pagination pathname="/dev/components" page={20} pages={20} label={copy.paginationLast} />
          </div>
        </div>
      </section>

      <section aria-labelledby="sec-empty" className="mt-12 border-t border-rule pt-8">
        <h2 id="sec-empty" className="text-[1.6rem] font-semibold text-ink">
          {copy.emptyHeading}
        </h2>
        <EmptyState
          className="mt-5"
          headingLevel={3}
          title={copy.emptyTitle}
          body={copy.emptyBody}
          action={{ href: '/dev/components', label: copy.emptyAction, variant: 'primary' }}
          secondaryAction={{ href: '/', label: copy.emptySecondary, variant: 'quiet' }}
        />
      </section>

      <section aria-labelledby="sec-source" className="mt-12 border-t border-rule pt-8">
        <h2 id="sec-source" className="text-[1.6rem] font-semibold text-ink">
          {copy.sourceHeading}
        </h2>
        <div className="mt-4 flex flex-wrap gap-6">
          <SourceLink href="https://www.jra.go.jp/keiba/program/2027/pdf/listed.pdf" />
          <SourceLink href="https://www.kentuckyderby.com/tickets/2027/" />
          <SourceLink href="https://japanracing.jp/en/racing/schedule/graded/list/2027.html" />
        </div>
      </section>
    </>
  );
}
