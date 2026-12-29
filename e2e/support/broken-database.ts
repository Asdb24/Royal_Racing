import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';

export interface SiteWithSwitch {
  url: string;
  cutDatabase(): void;
  restoreDatabase(): void;
  stop(): Promise<void>;
}

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port));
  });
}

async function freePort(): Promise<number> {
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function waitUntilReady(url: string, server: ChildProcess): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`The second site stopped with code ${server.exitCode}`);
    const ok = await fetch(`${url}/api/health`).then((res) => res.ok, () => false);
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('The second site did not start');
}

/** Passes database traffic through until it is cut. */
function createRelay(target: URL) {
  const open = new Set<net.Socket>();
  let connected = true;
  const relay = net.createServer((client) => {
    if (!connected) {
      client.destroy();
      return;
    }
    const upstream = net.connect(Number(target.port || 5432), target.hostname);
    for (const socket of [client, upstream]) {
      open.add(socket);
      socket.on('error', () => socket.destroy());
      socket.on('close', () => {
        open.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });

  return {
    server: relay,
    cut() {
      connected = false;
      for (const socket of open) socket.destroy();
    },
    restore() {
      connected = true;
    },
  };
}

/**
 * A second copy of the built site behind its own database connection, so one
 * test can lose the database while the others keep theirs.
 */
export async function startSiteWithSwitch(): Promise<SiteWithSwitch> {
  const target = new URL(process.env.DATABASE_URL!);
  const relay = createRelay(target);
  const databaseUrl = new URL(target);
  databaseUrl.hostname = '127.0.0.1';
  databaseUrl.port = String(await listen(relay.server));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.resolve('.next/standalone/server.js')], {
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl.href,
      SITE_URL: url,
      MAIL_FROM: process.env.MAIL_FROM || 'Royal Racing <noreply@royal-racing.example>',
      HOSTNAME: '0.0.0.0',
      PORT: String(port),
    },
    stdio: 'ignore',
  });

  const stop = async () => {
    const exited = new Promise((resolve) => server.once('exit', resolve));
    if (server.exitCode === null && server.kill()) await exited;
    relay.cut();
    await new Promise((resolve) => relay.server.close(resolve));
  };
  try {
    await waitUntilReady(url, server);
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    url,
    cutDatabase: relay.cut,
    restoreDatabase: relay.restore,
    stop,
  };
}
