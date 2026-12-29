import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** Unknown API addresses answer in JSON instead of rendering the site's 404 page. */
function notFound(): NextResponse {
  return NextResponse.json({ error: 'not_found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}

export {
  notFound as DELETE,
  notFound as GET,
  notFound as OPTIONS,
  notFound as PATCH,
  notFound as POST,
  notFound as PUT,
};
