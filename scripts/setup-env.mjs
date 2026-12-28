import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function setupEnv(rootDir = process.cwd()) {
  const examplePath = path.join(rootDir, '.env.example');
  const envPath = path.join(rootDir, '.env');
  const template = fs.readFileSync(examplePath, 'utf8');
  const secret = crypto.randomBytes(32).toString('base64url');
  if (!/^AUTH_SECRET=[^\r\n]*/m.test(template)) {
    throw new Error('.env.example must contain an AUTH_SECRET= line');
  }
  const content = template.replace(/^AUTH_SECRET=[^\r\n]*/m, `AUTH_SECRET=${secret}`);
  try {
    fs.writeFileSync(envPath, content, { flag: 'wx', mode: 0o600 });
    return 'created';
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'EEXIST') {
      return 'exists';
    }
    throw err;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const outcome = setupEnv();
  if (outcome === 'created') {
    console.log('Created .env with a random AUTH_SECRET.');
  } else {
    console.log('.env already exists; leaving it unchanged.');
  }
}
