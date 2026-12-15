const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const TEST_PORT = 3456;
const TEST_DB = path.join(os.tmpdir(), `espaciosync_test_${Date.now()}.db`);

function startServer() {
  return new Promise((resolve, reject) => {
    const proc = spawn('node', [path.join(__dirname, 'server.js')], {
      env: { ...process.env, PORT: String(TEST_PORT), ESPACIOSYNC_DB: TEST_DB },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    proc.stdout.on('data', (d) => {
      if (d.toString().includes('activo')) resolve(proc);
    });
    proc.stderr.on('data', (d) => console.error('[server stderr]', d.toString()));
    setTimeout(() => reject(new Error('Server start timeout')), 5000);
  });
}

function connectWs(userName, token, docId) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(TEST_PORT, '127.0.0.1', () => {
      const key = crypto.randomBytes(16).toString('base64');
      socket.write(
        `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${TEST_PORT}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });

    const received = [];
    let upgraded = false;
    let buf = Buffer.alloc(0);

    function sendJson(obj) {
      const payload = Buffer.from(JSON.stringify(obj), 'utf8');
      const mask = crypto.randomBytes(4);
      let header;
      if (payload.length < 126) {
        header = Buffer.alloc(2);
        header[0] = 0x81;
        header[1] = 0x80 | payload.length;
      } else {
        header = Buffer.alloc(4);
        header[0] = 0x81;
        header[1] = 0x80 | 126;
        header.writeUInt16BE(payload.length, 2);
      }
      const masked = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
      socket.write(Buffer.concat([header, mask, masked]));
    }

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        upgraded = true;
        buf = buf.subarray(idx + 4);
        sendJson({ type: 'join', userName, color: '#1a73e8', token, docId });
      }
      while (buf.length >= 2) {
        let len = buf[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          off = 4;
        }
        if (buf.length < off + len) return;
        const msgStr = buf.subarray(off, off + len).toString('utf8');
        buf = buf.subarray(off + len);
        try {
          const msg = JSON.parse(msgStr);
          received.push(msg);
          if (msg.type === 'joined') resolve({ socket, sendJson, received });
        } catch (_) {}
      }
    });
    socket.on('error', reject);
  });
}

async function run() {
  console.log('1. Iniciando servidor EspacioSync con SQLite persistente...');
  let srv = await startServer();

  try {
    console.log('2. Conectando dos colaboradores (Ana y Carlos) mediante enlace compartido...');
    const clientA = await connectWs('Ana García', 'demo-sheet-edit', 'sheet-presupuesto');
    const clientB = await connectWs('Carlos Mendoza', 'demo-sheet-edit', 'sheet-presupuesto');

    await new Promise((r) => setTimeout(r, 150));

    // Socio A edita celda B2 en la hoja compartida
    console.log('3. Ana edita la celda B2 (19900) y Carlos debe recibirlo en tiempo real...');
    clientA.sendJson({
      type: 'rpc',
      reqId: 1,
      action: 'upsert_cells',
      token: 'demo-sheet-edit',
      payload: {
        sheet_id: 'tab-resumen',
        cells: [{ cell_key: 'B2', value: '19900', formula: null, format: { numFmt: 'currency' } }],
      },
    });

    await new Promise((r) => setTimeout(r, 250));
    const syncAtB = clientB.received.find((m) => m.type === 'sync' && m.eventType === 'upsert_cells');
    assert(syncAtB, 'Carlos no recibió la actualización en tiempo real de la celda B2');
    assert.strictEqual(syncAtB.data.cells[0].value, '19900');
    console.log('   OK: Carlos recibió B2 = 19900 en tiempo real.');

    // Socio B crea un evento en el calendario compartido
    console.log('4. Carlos crea un evento en el calendario compartido y Ana lo recibe en tiempo real...');
    clientB.sendJson({
      type: 'rpc',
      reqId: 2,
      action: 'upsert_event',
      token: 'demo-cal-edit',
      payload: {
        event: {
          document_id: 'cal-principal',
          title: 'Reunión de prueba E2E',
          start_iso: '2026-12-20T10:00:00',
          end_iso: '2026-12-20T11:00:00',
          all_day: false,
          recurrence: 'none',
          color: '#0f9d58',
          category: 'Reunión',
        },
      },
    });

    await new Promise((r) => setTimeout(r, 250));
    const syncEventAtA = clientA.received.find((m) => m.type === 'sync' && m.eventType === 'upsert_event');
    assert(syncEventAtA, 'Ana no recibió el nuevo evento en tiempo real');
    assert.strictEqual(syncEventAtA.data.event.title, 'Reunión de prueba E2E');
    console.log('   OK: Ana recibió el evento "Reunión de prueba E2E" en tiempo real.');

    clientA.socket.destroy();
    clientB.socket.destroy();
    srv.kill();

    // Reiniciar servidor para verificar persistencia en SQLite
    console.log('5. Reiniciando servidor para verificar persistencia en SQLite...');
    srv = await startServer();
    const res = await fetch(`http://127.0.0.1:${TEST_PORT}/api/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'bootstrap' }),
    });
    const boot = await res.json();
    assert(boot.ok, 'Bootstrap falló después de reiniciar');
    const b2 = boot.data.cells.find((c) => c.sheet_id === 'tab-resumen' && c.cell_key === 'B2');
    assert.strictEqual(b2.value, '19900', 'La celda B2 no persistió tras reiniciar');
    const ev = boot.data.events.find((e) => e.title === 'Reunión de prueba E2E');
    assert(ev, 'El evento no persistió tras reiniciar');
    console.log('   OK: Datos persistidos correctamente tras reinicio.');
    console.log('TODAS LAS PRUEBAS PASARON EXITOSAMENTE.');
  } finally {
    srv.kill();
    try { fs.unlinkSync(TEST_DB); } catch {}
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
