import http from 'node:http';
import net from 'node:net';

export interface CapturedMail {
  id: number;
  from: string;
  to: string[];
  subject: string;
  raw: string;
  decoded: string;
  receivedAt: string;
}

function decodeQuotedPrintable(input: string): string {
  const joined = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < joined.length; i += 1) {
    if (joined[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(joined.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(joined.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const charCode = joined.charCodeAt(i);
      if (charCode < 128) bytes.push(charCode);
      else bytes.push(...Buffer.from(joined[i]!, 'utf8'));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function decodeSubject(raw: string): string {
  const unfolded = raw.replace(/\r?\n[ \t]+/g, ' ');
  const match = unfolded.match(/^Subject:\s*(.+)$/im);
  if (!match?.[1]) return '';
  return match[1]
    .trim()
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?UTF-8\?([QB])\?([^?]+)\?=/gi, (_, mode: string, encoded: string) =>
      mode.toUpperCase() === 'B'
        ? Buffer.from(encoded, 'base64').toString('utf8')
        : decodeQuotedPrintable(encoded.replace(/_/g, ' ')),
    );
}

function decodeBody(raw: string): string {
  const separatorIdx = raw.search(/\r?\n\r?\n/);
  const body = separatorIdx === -1 ? raw : raw.slice(separatorIdx);
  if (/Content-Transfer-Encoding:\s*quoted-printable/i.test(raw)) {
    return decodeQuotedPrintable(body);
  }
  if (/Content-Transfer-Encoding:\s*base64/i.test(raw)) {
    return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  }
  return body;
}

function extractAddress(command: string): string {
  const match = command.match(/<([^>]+)>/);
  return (match?.[1] ?? command.replace(/^(MAIL FROM|RCPT TO):/i, '')).trim();
}

export interface SmtpCatcher {
  smtpPort: number;
  apiUrl: string;
  close(): Promise<void>;
}

function handleSmtpCommand(
  socket: net.Socket,
  line: string,
  state: { from: string; to: string[]; inData: boolean; dataLines: string[] },
): void {
  const upper = line.toUpperCase();
  if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
    socket.write('250-127.0.0.1\r\n250 OK\r\n');
  } else if (upper.startsWith('MAIL FROM:')) {
    state.from = extractAddress(line);
    socket.write('250 OK\r\n');
  } else if (upper.startsWith('RCPT TO:')) {
    state.to.push(extractAddress(line));
    socket.write('250 OK\r\n');
  } else if (upper === 'DATA') {
    state.inData = true;
    state.dataLines = [];
    socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
  } else if (upper === 'RSET') {
    state.from = '';
    state.to = [];
    state.dataLines = [];
    socket.write('250 OK\r\n');
  } else if (upper === 'QUIT') {
    socket.end('221 Bye\r\n');
  } else {
    socket.write('250 OK\r\n');
  }
}

function attachSmtpConnection(
  socket: net.Socket,
  messages: CapturedMail[],
  onId: () => number,
): void {
  let buffer = '';
  const state = { from: '', to: [] as string[], inData: false, dataLines: [] as string[] };
  socket.write('220 127.0.0.1 Royal Racing Test SMTP Ready\r\n');

  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    while (true) {
      const idx = buffer.indexOf('\n');
      if (idx === -1) break;
      const rawLine = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (!state.inData) {
        handleSmtpCommand(socket, rawLine, state);
        continue;
      }
      if (rawLine !== '.') {
        state.dataLines.push(rawLine.startsWith('..') ? rawLine.slice(1) : rawLine);
        continue;
      }
      state.inData = false;
      const raw = state.dataLines.join('\r\n');
      messages.push({
        id: onId(),
        from: state.from,
        to: [...state.to],
        subject: decodeSubject(raw),
        raw,
        decoded: decodeBody(raw),
        receivedAt: new Date().toISOString(),
      });
      state.from = '';
      state.to = [];
      state.dataLines = [];
      socket.write('250 Queued\r\n');
    }
  });
}

export async function startSmtpCatcher(smtpPort = 10259, apiPort = 10260): Promise<SmtpCatcher> {
  const messages: CapturedMail[] = [];
  let nextId = 1;
  const smtpServer = net.createServer((socket) => {
    attachSmtpConnection(socket, messages, () => nextId++);
  });

  const apiServer = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'DELETE' && req.url === '/messages') {
      messages.length = 0;
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'GET' && req.url?.startsWith('/messages')) {
      res.end(JSON.stringify(messages));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await Promise.all([
    new Promise<void>((resolve) => smtpServer.listen(smtpPort, '127.0.0.1', resolve)),
    new Promise<void>((resolve) => apiServer.listen(apiPort, '127.0.0.1', resolve)),
  ]);

  return {
    smtpPort,
    apiUrl: `http://127.0.0.1:${apiPort}`,
    async close() {
      await Promise.all([
        new Promise<void>((resolve) => smtpServer.close(() => resolve())),
        new Promise<void>((resolve) => apiServer.close(() => resolve())),
      ]);
    },
  };
}

export async function waitForMail(
  apiUrl: string,
  toEmail: string,
  marker: string,
  timeoutMs = 10_000,
): Promise<CapturedMail> {
  const target = toEmail.trim().toLowerCase();
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await fetch(`${apiUrl}/messages`);
    const list = (await res.json()) as CapturedMail[];
    const match = [...list]
      .reverse()
      .find(
        (m) =>
          m.to.some((addr) => addr.toLowerCase() === target) &&
          m.decoded.includes(marker),
      );
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for mail to ${toEmail} containing "${marker}"`);
}

export function extractActionUrl(mail: CapturedMail, marker: string): string {
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`https?://[^\\s"'<>]*${escaped}[^\\s"'<>]*`);
  const match = mail.decoded.match(re);
  if (!match?.[0]) {
    throw new Error(`No URL containing "${marker}" found in mail to ${mail.to.join(',')}`);
  }
  return match[0].replace(/&amp;/g, '&');
}
