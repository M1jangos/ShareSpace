const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PORT = process.env.PORT || 3000;
const PUBLIC_HTML = path.join(__dirname, 'public', 'index.html');
const DB_SCRIPT = path.join(__dirname, 'db.py');

const USE_SUPABASE = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_KEY);
let dbCall;

if (USE_SUPABASE) {
  const { dbCallSupabase } = require('./db_supabase');
  dbCall = dbCallSupabase;
  console.log('Modo base de datos: Supabase PostgreSQL');
} else {
  // --- Persistent Python SQLite Worker ---
  const py = spawn('python3', [DB_SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] });
  let reqCounter = 0;
  const pending = new Map();
  let stdoutBuf = '';
  let dbReady = false;
  const readyQueue = [];

  py.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8');
    let idx;
    while ((idx = stdoutBuf.indexOf('\n')) !== -1) {
      const line = stdoutBuf.slice(0, idx).trim();
      stdoutBuf = stdoutBuf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.ready && !dbReady) {
          dbReady = true;
          readyQueue.forEach((fn) => fn());
          readyQueue.length = 0;
          continue;
        }
        const resolver = pending.get(msg._reqId);
        if (resolver) {
          pending.delete(msg._reqId);
          resolver(msg);
        }
      } catch (e) {
        console.error('DB parse error:', e.message);
      }
    }
  });

  py.stderr.on('data', (d) => console.error('[db.py]', d.toString()));

  dbCall = function (payload) {
    return new Promise((resolve) => {
      const exec = () => {
        const id = ++reqCounter;
        pending.set(id, resolve);
        py.stdin.write(JSON.stringify({ ...payload, _reqId: id }) + '\n');
      };
      if (dbReady) exec();
      else readyQueue.push(exec);
    });
  };
}

// --- Minimal RFC 6455 WebSocket Implementation (Zero Dependencies) ---
const clients = new Set();

function wsEncodeFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function wsSend(client, obj) {
  if (client.socket.writable && !client.closed) {
    try {
      client.socket.write(wsEncodeFrame(JSON.stringify(obj)));
    } catch (_) {}
  }
}

function broadcastPresence() {
  const list = [];
  for (const c of clients) {
    if (!c.closed && c.userName) {
      list.push({
        clientId: c.id,
        userName: c.userName,
        color: c.color,
        docId: c.docId,
        editingTarget: c.editingTarget || null,
      });
    }
  }
  const msg = { type: 'presence', users: list };
  for (const c of clients) wsSend(c, msg);
}

function broadcastSync(eventType, data, excludeClientId = null) {
  const msg = { type: 'sync', eventType, data };
  for (const c of clients) {
    if (c.id !== excludeClientId) wsSend(c, msg);
  }
}

function handleWsUpgrade(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const client = {
    id: crypto.randomBytes(6).toString('hex'),
    socket,
    userName: 'Invitado',
    color: '#1a73e8',
    docId: null,
    token: null,
    editingTarget: null,
    closed: false,
  };
  clients.add(client);

  let buf = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        payloadLen = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + payloadLen) return;

      const mask = masked ? buf.subarray(offset, offset + 4) : null;
      const raw = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
      buf = buf.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x8) {
        client.closed = true;
        clients.delete(client);
        socket.end();
        broadcastPresence();
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        const pong = Buffer.alloc(2);
        pong[0] = 0x8a;
        pong[1] = 0;
        socket.write(pong);
        continue;
      }
      if (opcode === 0x1 || opcode === 0x0) {
        const decoded = Buffer.alloc(raw.length);
        for (let i = 0; i < raw.length; i++) {
          decoded[i] = mask ? raw[i] ^ mask[i % 4] : raw[i];
        }
        try {
          const msg = JSON.parse(decoded.toString('utf8'));
          onWsMessage(client, msg);
        } catch (_) {}
      }
    }
  });

  socket.on('close', () => {
    client.closed = true;
    clients.delete(client);
    broadcastPresence();
  });
  socket.on('error', () => {
    client.closed = true;
    clients.delete(client);
  });
}

async function onWsMessage(client, msg) {
  if (msg.type === 'join') {
    client.userName = msg.userName || 'Invitado';
    client.color = msg.color || '#1a73e8';
    client.docId = msg.docId || null;
    client.token = msg.token || null;
    wsSend(client, { type: 'joined', clientId: client.id });
    broadcastPresence();
  } else if (msg.type === 'editing') {
    client.editingTarget = msg.target || null;
    client.docId = msg.docId || client.docId;
    broadcastPresence();
  } else if (msg.type === 'rpc') {
    const res = await dbCall({ action: msg.action, payload: msg.payload || {}, token: msg.token ?? client.token, userName: client.userName });
    wsSend(client, { type: 'rpc_res', reqId: msg.reqId, res });
    if (res.ok && ['upsert_event', 'delete_event', 'upsert_cells', 'upsert_sheet_meta', 'upsert_project_item', 'delete_project_item', 'create_document', 'trash_document', 'create_share_link', 'revoke_share_link'].includes(msg.action)) {
      broadcastSync(msg.action, res, client.id);
    }
  }
}

// --- HTTP Server ---
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    try {
      let html = fs.readFileSync(PUBLIC_HTML, 'utf8');
      html = html.replace('<head>', '<head>\n  <script>window.__ENABLE_BACKEND__ = true;</script>');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } catch (e) {
      res.writeHead(500);
      res.end('Error cargando la interfaz: ' + e.message);
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, clients: clients.size }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/rpc') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const result = await dbCall(parsed);
        if (result.ok && ['upsert_event', 'delete_event', 'upsert_cells', 'upsert_sheet_meta', 'upsert_project_item', 'delete_project_item', 'create_document', 'trash_document', 'create_share_link', 'revoke_share_link'].includes(parsed.action)) {
          broadcastSync(parsed.action, result, null);
        }
        res.writeHead(result.code || 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.on('upgrade', (req, socket) => {
  if (req.url.startsWith('/ws')) {
    handleWsUpgrade(req, socket);
  } else {
    socket.destroy();
  }
});

server.listen(PORT, () => {
  console.log(`EspacioSync servidor activo en http://localhost:${PORT}`);
});
