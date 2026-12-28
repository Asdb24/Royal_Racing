import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SECRET_KEYS = [
  'AUTH_SECRET',
  'TICKET_SECRET',
  'PAYMENT_SIMULATOR_SECRET',
  'JOBS_SECRET',
];

function generateDistinctSecrets(count) {
  const secrets = [];
  const seen = new Set();
  while (secrets.length < count) {
    const candidate = crypto.randomBytes(32).toString('base64url');
    if (!seen.has(candidate)) {
      seen.add(candidate);
      secrets.push(candidate);
    }
  }
  return secrets;
}

export function setupEnv(rootDir = process.cwd()) {
  const examplePath = path.join(rootDir, '.env.example');
  const envPath = path.join(rootDir, '.env');
  const template = fs.readFileSync(examplePath, 'utf8');
  const values = generateDistinctSecrets(SECRET_KEYS.length);
  let content = template;

  for (let i = 0; i < SECRET_KEYS.length; i++) {
    const key = SECRET_KEYS[i];
    const pattern = new RegExp(`^${key}=[^\\r\\n]*`, 'm');
    if (!pattern.test(content)) {
      throw new Error(`.env.example must contain a ${key}= line`);
    }
    content = content.replace(pattern, `${key}=${values[i]}`);
  }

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
    console.log('Created .env with random secrets.');
  } else {
    console.log('.env already exists; leaving it unchanged.');
  }
}
