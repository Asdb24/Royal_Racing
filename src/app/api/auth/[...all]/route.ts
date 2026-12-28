import { toNextJsHandler } from 'better-auth/next-js';
import { after } from 'next/server';
import { db } from '@/db/client';
import { getSharedAuth, registerAuthBackground, type AuthInstance } from '@/modules/identity';

export const dynamic = 'force-dynamic';

registerAuthBackground((work) => {
  after(() => work);
});

let cachedAuth: AuthInstance | undefined;
let cachedHandler: ReturnType<typeof toNextJsHandler> | undefined;

function getHandler(): ReturnType<typeof toNextJsHandler> {
  const auth = getSharedAuth(db());
  if (auth !== cachedAuth || !cachedHandler) {
    cachedAuth = auth;
    cachedHandler = toNextJsHandler(auth);
  }
  return cachedHandler;
}

export async function GET(request: Request): Promise<Response> {
  return getHandler().GET(request);
}

export async function POST(request: Request): Promise<Response> {
  return getHandler().POST(request);
}
