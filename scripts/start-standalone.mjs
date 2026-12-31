import { cpSync, copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function loadOptionalEnvFile(root = process.cwd()) {
  const envPath = path.join(root, '.env');
  if (existsSync(envPath) && statSync(envPath).isFile()) {
    process.loadEnvFile(envPath);
  }
}

export function prepareStandaloneAssets(root = process.cwd()) {
  const standaloneDir = path.join(root, '.next', 'standalone');
  const serverEntry = path.join(standaloneDir, 'server.js');
  const staticSrc = path.join(root, '.next', 'static');
  if (!existsSync(staticSrc) || !existsSync(serverEntry)) {
    throw new Error('Standalone build output is missing. Run npm run build first.');
  }
  const staticDest = path.join(standaloneDir, '.next', 'static');
  const publicSrc = path.join(root, 'public');
  const publicDest = path.join(standaloneDir, 'public');
  const journalSrc = path.join(root, 'drizzle', 'meta', '_journal.json');
  const journalDest = path.join(standaloneDir, 'drizzle', 'meta', '_journal.json');
  const dataSrc = path.join(root, 'data');
  const dataDest = path.join(standaloneDir, 'data');

  rmSync(staticDest, { recursive: true, force: true });
  cpSync(staticSrc, staticDest, { recursive: true });

  // The old copies go first, so a folder deleted from the source is not served from the last build.
  rmSync(publicDest, { recursive: true, force: true });
  rmSync(dataDest, { recursive: true, force: true });
  if (existsSync(publicSrc)) {
    cpSync(publicSrc, publicDest, { recursive: true });
  }
  if (existsSync(journalSrc)) {
    mkdirSync(path.dirname(journalDest), { recursive: true });
    copyFileSync(journalSrc, journalDest);
  }
  if (existsSync(dataSrc)) {
    cpSync(dataSrc, dataDest, { recursive: true });
  }
}

/** Docker and many shells set HOSTNAME to the machine's own name, so only an address is taken from it. */
export function resolveBindHost(hostname) {
  const value = (hostname?.trim() ?? '').replace(/^\[(.*)\]$/, '$1').toLowerCase();
  // Next.js cannot build page addresses from an IPv6 zone such as fe80::1%eth0.
  const usable = value === 'localhost' || (isIP(value) !== 0 && !value.includes('%'));
  return usable ? value : '0.0.0.0';
}

function resolveDefaultPort() {
  if (process.env.SITE_URL) {
    try {
      const parsed = new URL(process.env.SITE_URL);
      if (parsed.port) return parsed.port;
    } catch {
      // Fall back to default port when SITE_URL is invalid
    }
  }
  return '3100';
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const root = process.cwd();
  loadOptionalEnvFile(root);
  prepareStandaloneAssets(root);
  process.env.HOSTNAME = resolveBindHost(process.env.HOSTNAME);
  process.env.PORT = process.env.PORT || resolveDefaultPort();
  await import(pathToFileURL(path.join(root, '.next', 'standalone', 'server.js')).href);
}
