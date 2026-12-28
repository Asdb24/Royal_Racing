import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const standaloneDir = path.join(root, '.next', 'standalone');
const staticSrc = path.join(root, '.next', 'static');
const staticDest = path.join(standaloneDir, '.next', 'static');
const publicSrc = path.join(root, 'public');
const publicDest = path.join(standaloneDir, 'public');

rmSync(staticDest, { recursive: true, force: true });
cpSync(staticSrc, staticDest, { recursive: true });

if (existsSync(publicSrc)) {
  rmSync(publicDest, { recursive: true, force: true });
  cpSync(publicSrc, publicDest, { recursive: true });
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

process.env.HOSTNAME = '0.0.0.0';
process.env.PORT = process.env.PORT || resolveDefaultPort();

await import(pathToFileURL(path.join(standaloneDir, 'server.js')).href);
