/**
 * test-postgis.mjs — src/postgis.mjs 的零依赖自测
 *
 * 本机没有 PostgreSQL 也能跑：内置一个假的 PostgreSQL 服务端（node:net），
 * 手工收发协议帧，验证客户端实现的正确性。
 *
 * 覆盖：
 *   1. parseConnString / escapeLiteral / bindParams / escapeIdentifier
 *   2. StartupMessage 参数、AuthenticationOk、ParameterStatus、BackendKeyData、ReadyForQuery
 *   3. Simple Query 的 RowDescription + DataRow + CommandComplete 解析（含类型转换、NULL）
 *   4. 多语句（一次 'Q' 多个结果集）取最后一个
 *   5. ErrorResponse → 可读 Error（code/message/detail），且连接仍可用
 *   6. close() 发 Terminate('X')
 *   7. 认证：CleartextPassword(3) / MD5Password(5) / SCRAM-SHA-256(10,11,12)
 *   8. SCRAM 服务端签名校验失败必须报错；只给 SCRAM-SHA-256-PLUS 必须给清晰错误
 *   9. 连接超时；查询中途 socket 被销毁要 reject
 *  10. listPostgisLayers（主 SQL + count，以及 geometry_columns 回退）
 *  11. readPostgisLayer（几何解析、剔除几何列、total/truncated、SRID 警告）
 *
 * 运行：node scripts/test-postgis.mjs
 */

import net from 'node:net';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

import {
  connect,
  parseConnString,
  escapeLiteral,
  escapeIdentifier,
  bindParams,
  listPostgisLayers,
  readPostgisLayer,
} from '../src/postgis.mjs';

// ═══════════════════════════ 帧工具 ═══════════════════════════

const int16 = (n) => {
  const b = Buffer.allocUnsafe(2);
  b.writeInt16BE(n, 0);
  return b;
};
const int32 = (n) => {
  const b = Buffer.allocUnsafe(4);
  b.writeInt32BE(n, 0);
  return b;
};
const cstr = (s) => Buffer.from(`${s}\0`, 'utf8');

/** 后端消息：1 字节类型 + int32 长度（含自身） */
function frame(type, ...parts) {
  const body = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(String(p), 'utf8'))));
  const head = Buffer.allocUnsafe(5);
  head.write(type, 0, 1, 'latin1');
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}

function rowDescription(fields) {
  const parts = [int16(fields.length)];
  for (const f of fields) {
    parts.push(cstr(f.name), int32(f.tableOid ?? 0), int16(0), int32(f.oid ?? 25), int16(-1), int32(-1), int16(0));
  }
  return frame('T', ...parts);
}

function dataRow(values) {
  const parts = [int16(values.length)];
  for (const v of values) {
    if (v === null || v === undefined) {
      parts.push(int32(-1));
    } else {
      const b = Buffer.from(String(v), 'utf8');
      parts.push(int32(b.length), b);
    }
  }
  return frame('D', ...parts);
}

function errorResponse({ severity = 'ERROR', code = 'XX000', message = 'boom', detail, hint, position }) {
  const parts = [Buffer.from(`S${severity}\0V${severity}\0C${code}\0M${message}\0`, 'utf8')];
  if (detail) parts.push(cstr(`D${detail}`));
  if (hint) parts.push(cstr(`H${hint}`));
  if (position) parts.push(cstr(`P${position}`));
  parts.push(Buffer.from([0]));
  return frame('E', ...parts);
}

// ═══════════════════════════ 假服务端的缓冲读取器 ═══════════════════════════

class Reader {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.waiters = [];
    this.error = null;
    socket.on('data', (chunk) => {
      this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
      this.wake();
    });
    socket.on('error', (err) => this.fail(err));
    socket.on('close', () => this.fail(new Error('fake server: socket closed')));
  }

  wake() {
    for (const w of this.waiters.splice(0)) w();
  }

  fail(err) {
    if (this.error) return;
    this.error = err;
    this.wake();
  }

  async ensure(n) {
    while (this.buf.length < n) {
      if (this.error) throw this.error;
      await new Promise((resolve) => this.waiters.push(resolve));
    }
  }

  /** StartupMessage：没有类型字节，长度含自身 */
  async nextStartup() {
    await this.ensure(4);
    const len = this.buf.readInt32BE(0);
    await this.ensure(len);
    const body = Buffer.from(this.buf.subarray(4, len));
    this.buf = this.buf.subarray(len);
    return body;
  }

  async nextMessage() {
    await this.ensure(5);
    const type = String.fromCharCode(this.buf[0]);
    const len = this.buf.readInt32BE(1);
    await this.ensure(1 + len);
    const body = Buffer.from(this.buf.subarray(5, 1 + len));
    this.buf = this.buf.subarray(1 + len);
    return { type, body };
  }
}

// ═══════════════════════════ SCRAM 服务端侧 ═══════════════════════════

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data, 'utf8').digest();

function parseAttrs(text) {
  const out = Object.create(null);
  for (const piece of String(text).split(',')) {
    const eq = piece.indexOf('=');
    if (eq === -1) continue;
    out[piece.slice(0, eq)] = piece.slice(eq + 1);
  }
  return out;
}

function xor(a, b) {
  const out = Buffer.allocUnsafe(Math.min(a.length, b.length));
  for (let i = 0; i < out.length; i += 1) out[i] = a[i] ^ b[i];
  return out;
}

/**
 * 假服务端 SCRAM-SHA-256：
 *   R(10) → 收 client-first → R(11) server-first → 收 client-final → 校验 proof → R(12) v= → R(0)
 * 返回 { ok, serverSignature }，ok=false 表示 proof 校验失败。
 */
async function scramServerSide(socket, reader, password, { badSignature = false } = {}) {
  socket.write(frame('R', int32(10), Buffer.from('SCRAM-SHA-256\0\0', 'utf8')));

  const init = await reader.nextMessage();
  assert.equal(init.type, 'p', 'SASLInitialResponse 应该是 PasswordMessage(p)');
  const mechEnd = init.body.indexOf(0);
  const mechanism = init.body.toString('utf8', 0, mechEnd);
  const initLen = init.body.readInt32BE(mechEnd + 1);
  const clientFirst = init.body.toString('utf8', mechEnd + 5, mechEnd + 5 + initLen);
  assert.equal(mechanism, 'SCRAM-SHA-256', '客户端应选择 SCRAM-SHA-256');
  assert.match(clientFirst, /^n,,n=,r=[^,]+$/, 'client-first-message 格式应为 n,,n=,r=<nonce>');

  const clientFirstBare = clientFirst.slice(3);
  const cAttrs = parseAttrs(clientFirstBare);
  const serverNonce = crypto.randomBytes(12).toString('base64');
  const salt = crypto.randomBytes(16);
  const iterations = 4096;
  const serverFirst = `r=${cAttrs.r}${serverNonce},s=${salt.toString('base64')},i=${iterations}`;
  socket.write(frame('R', int32(11), Buffer.from(serverFirst, 'utf8')));

  const fin = await reader.nextMessage();
  assert.equal(fin.type, 'p', 'SASLResponse 应该是 PasswordMessage(p)');
  const clientFinal = fin.body.toString('utf8');
  assert.match(clientFinal, /^c=biws,r=[^,]+,p=[A-Za-z0-9+/=]+$/, 'client-final-message 格式应为 c=biws,r=…,p=…');

  const fAttrs = parseAttrs(clientFinal);
  assert.equal(fAttrs.c, 'biws', 'GS2 头 base64("n,,") 应为 biws');
  assert.ok(fAttrs.r.startsWith(cAttrs.r), 'client-final 的 nonce 应包含客户端 nonce');
  assert.equal(fAttrs.r, `${cAttrs.r}${serverNonce}`, 'client-final 的 nonce 应是 client+server 拼接');

  const clientFinalNoProof = clientFinal.slice(0, clientFinal.lastIndexOf(',p='));
  const authMessage = `${clientFirstBare},${serverFirst},${clientFinalNoProof}`;

  const salted = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, iterations, 32, 'sha256');
  const clientKey = hmac(salted, 'Client Key');
  const storedKey = crypto.createHash('sha256').update(clientKey).digest();
  const clientSignature = hmac(storedKey, authMessage);
  const proof = Buffer.from(fAttrs.p, 'base64');
  const recovered = xor(proof, clientSignature);
  const recoveredHash = crypto.createHash('sha256').update(recovered).digest();
  const proofOk = recoveredHash.equals(storedKey);

  const serverKey = hmac(salted, 'Server Key');
  const serverSignature = hmac(serverKey, authMessage).toString('base64');
  const sentSignature = badSignature ? crypto.randomBytes(32).toString('base64') : serverSignature;

  socket.write(frame('R', int32(12), Buffer.from(`v=${sentSignature}`, 'utf8')));
  socket.write(frame('R', int32(0)));
  return { proofOk, serverSignature };
}

// ═══════════════════════════ 假服务端 ═══════════════════════════

/**
 * opts:
 *   auth: 'trust' | 'cleartext' | 'md5' | 'scram' | 'scram-bad-signature' | 'scram-plus-only'
 *   password: 服务端认定的密码
 *   onQuery(sql, state) → 结果集数组 [{ fields:[{name,oid}], rows:[[...]], tag }]
 *   onStartup(state) → false 表示直接断开
 */
async function startFakeServer(opts = {}) {
  const state = {
    queries: [],
    terminated: false,
    startupParams: null,
    protocolVersion: null,
    authPayload: null,
    scram: null,
  };
  const sockets = new Set();

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    handleConnection(socket, opts, state).catch(() => {
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    port,
    state,
    /** 关闭监听并强制销毁所有残留连接，避免 server.close 卡在 keep-alive 连接上 */
    close: () =>
      new Promise((resolve) => {
        for (const s of sockets) s.destroy();
        sockets.clear();
        server.close(() => resolve());
      }),
  };
}

/** 起一个只接受连接、永不响应的服务端（用于超时测试） */
async function startBlackHole() {
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    close: () =>
      new Promise((resolve) => {
        for (const s of sockets) s.destroy();
        sockets.clear();
        server.close(() => resolve());
      }),
  };
}

async function handleConnection(socket, opts, state) {
  const reader = new Reader(socket);
  const startup = await reader.nextStartup();
  state.protocolVersion = startup.readInt32BE(0);

  const params = Object.create(null);
  let i = 4;
  while (i < startup.length) {
    const kEnd = startup.indexOf(0, i);
    if (kEnd === -1 || kEnd === i) break;
    const key = startup.toString('utf8', i, kEnd);
    const vEnd = startup.indexOf(0, kEnd + 1);
    if (vEnd === -1) break;
    params[key] = startup.toString('utf8', kEnd + 1, vEnd);
    i = vEnd + 1;
  }
  state.startupParams = params;

  const mode = opts.auth || 'trust';
  const password = opts.password ?? 'secret';

  if (mode === 'cleartext') {
    socket.write(frame('R', int32(3)));
    const msg = await reader.nextMessage();
    state.authPayload = msg.body.toString('utf8').replace(/\0$/, '');
    if (state.authPayload !== password) {
      socket.write(errorResponse({ code: '28P01', message: 'password authentication failed' }));
      socket.write(frame('Z', Buffer.from('I')));
      return;
    }
    socket.write(frame('R', int32(0)));
  } else if (mode === 'md5') {
    const salt = crypto.randomBytes(4);
    socket.write(frame('R', int32(5), salt));
    const msg = await reader.nextMessage();
    state.authPayload = msg.body.toString('utf8').replace(/\0$/, '');
    const inner = crypto.createHash('md5').update(`${password}${params.user ?? ''}`, 'utf8').digest('hex');
    const expected = `md5${crypto
      .createHash('md5')
      .update(Buffer.concat([Buffer.from(inner, 'utf8'), salt]))
      .digest('hex')}`;
    if (state.authPayload !== expected) {
      socket.write(errorResponse({ code: '28P01', message: 'md5 password mismatch' }));
      socket.write(frame('Z', Buffer.from('I')));
      return;
    }
    socket.write(frame('R', int32(0)));
  } else if (mode === 'scram') {
    state.scram = await scramServerSide(socket, reader, password);
  } else if (mode === 'scram-bad-signature') {
    state.scram = await scramServerSide(socket, reader, password, { badSignature: true });
  } else if (mode === 'scram-plus-only') {
    socket.write(frame('R', int32(10), Buffer.from('SCRAM-SHA-256-PLUS\0\0', 'utf8')));
    await new Promise((resolve) => setTimeout(resolve, 120));
    return;
  } else {
    socket.write(frame('R', int32(0)));
  }

  socket.write(frame('S', cstr('server_version'), cstr('16.2-fake')));
  socket.write(frame('S', cstr('client_encoding'), cstr('UTF8')));
  socket.write(frame('K', int32(4242), int32(987654321)));
  socket.write(frame('Z', Buffer.from('I')));

  for (;;) {
    let msg;
    try {
      msg = await reader.nextMessage();
    } catch {
      return;
    }
    if (msg.type === 'X') {
      state.terminated = true;
      socket.end();
      return;
    }
    if (msg.type !== 'Q') continue;

    const sql = msg.body.toString('utf8').replace(/\0$/, '');
    state.queries.push(sql);

    let sets;
    try {
      sets = opts.onQuery
        ? opts.onQuery(sql, state)
        : [{ fields: [{ name: 'one', oid: 23 }], rows: [['1']], tag: 'SELECT 1' }];
    } catch (err) {
      socket.write(errorResponse({ code: err.code || 'XX000', message: err.message, detail: err.detail }));
      socket.write(frame('Z', Buffer.from('I')));
      continue;
    }

    for (const rs of sets) {
      if (rs.fields && rs.fields.length) {
        socket.write(rowDescription(rs.fields));
        for (const row of rs.rows) socket.write(dataRow(row));
      }
      socket.write(frame('C', cstr(rs.tag || `SELECT ${(rs.rows || []).length}`)));
    }
    socket.write(frame('Z', Buffer.from('I')));
  }
}

// ═══════════════════════════ 测试运行器 ═══════════════════════════

const results = [];

async function test(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}  (${Date.now() - started}ms)`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log(`  ✗ ${name}  (${Date.now() - started}ms)`);
    console.log(`      ${err && err.message ? err.message.split('\n').join('\n      ') : err}`);
    if (err && err.stack) {
      const frames = err.stack.split('\n').slice(1, 4).join('\n      ');
      if (frames) console.log(`      ${frames}`);
    }
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function section(title) {
  console.log(`\n■ ${title}`);
}

// ═══════════════════════════ 用例 ═══════════════════════════

async function main() {
  console.log('postgis.mjs 自测（假 PostgreSQL 服务端，无需真实数据库）');
  console.log(`node ${process.version}`);

  // ───────────────── 1. 纯函数 ─────────────────
  section('1. 连接串解析 / 转义');

  await test('parseConnString: postgres://u:p@h:5433/db?sslmode=require', () => {
    const cfg = parseConnString('postgres://u:p@h:5433/db?sslmode=require');
    assert.equal(cfg.host, 'h');
    assert.equal(cfg.port, 5433);
    assert.equal(cfg.database, 'db');
    assert.equal(cfg.user, 'u');
    assert.equal(cfg.password, 'p');
    assert.equal(cfg.sslmode, 'require');
    assert.equal(cfg.ssl, true);
  });

  await test('parseConnString: 默认端口 / 百分号解码 / connect_timeout', () => {
    const cfg = parseConnString('postgresql://u:p%40ss@db.local/gis?sslmode=disable&connect_timeout=5');
    assert.equal(cfg.port, 5432);
    assert.equal(cfg.password, 'p@ss');
    assert.equal(cfg.ssl, false);
    assert.equal(cfg.connectTimeoutMs, 5000);
  });

  await test('parseConnString: 非法协议抛错', () => {
    assert.throws(() => parseConnString('mysql://u:p@h/db'), /协议/);
    assert.throws(() => parseConnString(''), TypeError);
  });

  await test('escapeLiteral: 单引号翻倍 / E\'\' 反斜杠 / null / 数字 / 布尔', () => {
    assert.equal(escapeLiteral("O'Brien"), "'O''Brien'");
    assert.equal(escapeLiteral('a\\b'), "E'a\\\\b'");
    assert.equal(escapeLiteral(null), 'NULL');
    assert.equal(escapeLiteral(42), '42');
    assert.equal(escapeLiteral(true), 'TRUE');
    assert.equal(escapeLiteral("x'; DROP TABLE t; --"), "'x''; DROP TABLE t; --'");
    assert.throws(() => escapeLiteral(NaN), /非有限/);
  });

  await test('escapeIdentifier: 双引号翻倍', () => {
    assert.equal(escapeIdentifier('roads'), '"roads"');
    assert.equal(escapeIdentifier('we"ird'), '"we""ird"');
    assert.throws(() => escapeIdentifier(''), /非空/);
  });

  await test('bindParams: 跳过字符串字面量与注释，只替换裸 $n', () => {
    const sql = `SELECT * FROM t WHERE a = $1 AND b = $2 -- $3 不该被替换
/* $4 也不该 */ AND c = 'x$5y' AND d = $$ $6 $$`;
    const out = bindParams(sql, ['hi', 7, 8, 9, 10, 11]);
    assert.match(out, /a = 'hi'/);
    assert.match(out, /b = 7/);
    assert.match(out, /-- \$3 不该被替换/);
    assert.match(out, /'x\$5y'/);
    assert.match(out, /\$\$ \$6 \$\$/);
  });

  await test('bindParams: 参数不足抛错', () => {
    assert.throws(() => bindParams('SELECT $2', ['only-one']), /\$2/);
  });

  // ───────────────── 2. 基础协议 ─────────────────
  section('2. 协议握手 + Simple Query');

  const srv = await startFakeServer({
    auth: 'trust',
    onQuery: (sql) => {
      if (sql.includes('multi_a')) {
        return [
          { fields: [{ name: 'first_col', oid: 23 }], rows: [['1']], tag: 'SELECT 1' },
          { fields: [{ name: 'second_col', oid: 25 }], rows: [['final']], tag: 'SELECT 1' },
        ];
      }
      if (sql.includes('boom')) {
        const err = new Error('relation "boom" does not exist');
        err.code = '42P01';
        err.detail = 'Table missing in schema public';
        throw err;
      }
      if (sql.includes('no_rows_cmd')) {
        return [{ fields: [], rows: [], tag: 'INSERT 0 3' }];
      }
      if (/^\s*SELECT\s+1\s*;?\s*$/.test(sql)) {
        return [{ fields: [{ name: 'one', oid: 23 }], rows: [['1']], tag: 'SELECT 1' }];
      }
      return [
        {
          fields: [
            { name: 'id', oid: 23 },
            { name: 'big', oid: 20 },
            { name: 'flag', oid: 16 },
            { name: 'name', oid: 25 },
            { name: 'ratio', oid: 701 },
            { name: 'doc', oid: 114 },
            { name: 'missing', oid: 25 },
          ],
          rows: [
            ['7', '9007199254740993', 't', '道路A', '0.5', '{"k":[1,2]}', null],
            ['8', '42', 'f', '道路B', '1', '{"k":[]}', 'has value'],
          ],
          tag: 'SELECT 2',
        },
      ];
    },
  });

  let session = null;

  await test('connect: StartupMessage 参数正确（196608 + user/database/client_encoding）', () => {
    return (async () => {
      session = await connect({ host: '127.0.0.1', port: srv.port, database: 'gis', user: 'gis_user', password: 'secret' });
      assert.equal(srv.state.protocolVersion, 196608);
      const p = srv.state.startupParams;
      assert.equal(p.user, 'gis_user');
      assert.equal(p.database, 'gis');
      assert.equal(p.client_encoding, 'UTF8');
      assert.equal(p.application_name, 'dsh-geocatalog');
      assert.equal(session.serverVersion, '16.2-fake');
      assert.equal(session.processId, 4242);
    })();
  });

  await test('query: fields / rows / rowCount / 类型转换 / NULL', async () => {
    const res = await session.query('SELECT id, big, flag, name, ratio, doc, missing FROM roads');
    assert.deepEqual(res.fields, ['id', 'big', 'flag', 'name', 'ratio', 'doc', 'missing']);
    assert.equal(res.rowCount, 2);
    assert.equal(res.rows.length, 2);
    assert.equal(res.rows[0].id, 7);
    assert.equal(res.rows[0].flag, true);
    assert.equal(res.rows[0].name, '道路A');
    assert.equal(res.rows[0].ratio, 0.5);
    assert.deepEqual(res.rows[0].doc, { k: [1, 2] });
    assert.equal(res.rows[0].missing, null);
    assert.equal(res.rows[1].flag, false);
    assert.equal(res.rows[1].missing, 'has value');
    // int8 超出安全整数范围时保留字符串，避免精度丢失
    assert.equal(res.rows[0].big, '9007199254740993');
    assert.equal(res.rows[1].big, 42);
  });

  await test('query: 多语句只返回最后一个结果集，不卡死', async () => {
    const res = await session.query('SELECT multi_a; SELECT multi_b');
    assert.deepEqual(res.fields, ['second_col']);
    assert.equal(res.rows[0].second_col, 'final');
  });

  await test('query: ErrorResponse → 可读 Error（code/message/detail）', async () => {
    let caught = null;
    try {
      await session.query('SELECT * FROM boom');
    } catch (err) {
      caught = err;
    }
    assert.ok(caught, '应该抛错');
    assert.equal(caught.name, 'PostgresError');
    assert.equal(caught.code, '42P01');
    assert.match(caught.message, /relation "boom" does not exist/);
    assert.match(caught.message, /42P01/);
    assert.match(caught.message, /Table missing in schema public/);
    assert.equal(caught.detail, 'Table missing in schema public');
  });

  await test('query: 出错后连接仍可用', async () => {
    const res = await session.query('SELECT 1');
    assert.equal(res.rows.length, 1);
    assert.equal(res.rows[0].one, 1);
  });

  await test('query: 无结果集的命令（INSERT）→ fields 空、rowCount 来自 tag', async () => {
    const res = await session.query('no_rows_cmd');
    assert.deepEqual(res.fields, []);
    assert.deepEqual(res.rows, []);
    assert.equal(res.rowCount, 3);
  });

  await test('query: params 走安全字面量内联', async () => {
    srv.state.queries.length = 0;
    await session.query('SELECT * FROM t WHERE name = $1 AND n = $2', ["O'Brien", 5]);
    const sent = srv.state.queries.at(-1);
    assert.match(sent, /name = 'O''Brien'/);
    assert.match(sent, /n = 5/);
  });

  await test('close: 发送 Terminate(X) 并销毁 socket', async () => {
    await session.close();
    await sleep(80);
    assert.equal(srv.state.terminated, true, '服务端应收到 TerminationMessage');
    assert.equal(session.isClosed, true);
  });

  await test('close 之后再 query 抛错', async () => {
    await assert.rejects(() => session.query('SELECT 1'), /关闭/);
  });

  await srv.close();

  // ───────────────── 3. 认证 ─────────────────
  section('3. 认证方式');

  await test('认证: CleartextPassword(3)', async () => {
    const s = await startFakeServer({ auth: 'cleartext', password: 'pw-clear' });
    const sess = await connect({ host: '127.0.0.1', port: s.port, database: 'd', user: 'u', password: 'pw-clear' });
    assert.equal(s.state.authPayload, 'pw-clear');
    await sess.close();
    await s.close();
  });

  await test('认证: MD5Password(5) = md5(md5(pw+user)+salt)', async () => {
    const s = await startFakeServer({ auth: 'md5', password: 'pw-md5' });
    const sess = await connect({ host: '127.0.0.1', port: s.port, database: 'd', user: 'md5user', password: 'pw-md5' });
    assert.match(s.state.authPayload, /^md5[0-9a-f]{32}$/);
    await sess.close();
    await s.close();
  });

  await test('认证: SCRAM-SHA-256 完整握手（服务端校验 proof 通过）', async () => {
    const s = await startFakeServer({ auth: 'scram', password: 'pw-scram' });
    const sess = await connect({ host: '127.0.0.1', port: s.port, database: 'd', user: 'scramuser', password: 'pw-scram' });
    assert.ok(s.state.scram, '服务端应完成 SCRAM 协商');
    assert.equal(s.state.scram.proofOk, true, '客户端 proof 应能被服务端验证');
    const res = await sess.query('SELECT 1');
    assert.equal(res.rows[0].one, 1);
    await sess.close();
    await s.close();
  });

  await test('认证: SCRAM 服务端签名不对 → 客户端必须报错', async () => {
    const s = await startFakeServer({ auth: 'scram-bad-signature', password: 'pw-scram' });
    await assert.rejects(
      () => connect({ host: '127.0.0.1', port: s.port, database: 'd', user: 'u', password: 'pw-scram' }),
      /签名校验失败/,
    );
    await sleep(50);
    await s.close();
  });

  await test('认证: 只给 SCRAM-SHA-256-PLUS → 清晰错误', async () => {
    const s = await startFakeServer({ auth: 'scram-plus-only' });
    await assert.rejects(
      () => connect({ host: '127.0.0.1', port: s.port, database: 'd', user: 'u', password: 'x' }),
      /SCRAM-SHA-256/,
    );
    await sleep(50);
    await s.close();
  });

  // ───────────────── 4. 故障路径 ─────────────────
  section('4. 超时与连接中断');

  await test('connectTimeoutMs: 服务端不响应 → 超时 reject', async () => {
    const black = await startBlackHole();
    const started = Date.now();
    await assert.rejects(
      () => connect({ host: '127.0.0.1', port: black.port, database: 'd', user: 'u', connectTimeoutMs: 300 }),
      /超时/,
    );
    assert.ok(Date.now() - started < 2000, '超时应在 2s 内生效');
    await black.close();
  });

  await test('ssl:true 时先发 SSLRequest；服务端回 N 要给出清晰错误', async () => {
    const sockets = new Set();
    let seenCode = null;
    const raw = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => sockets.delete(socket));
      socket.once('data', (chunk) => {
        // SSLRequest：int32 长度=8 + int32 code
        if (chunk.length >= 8) seenCode = chunk.readInt32BE(4);
        socket.write(Buffer.from('N', 'latin1'));
      });
    });
    await new Promise((resolve) => raw.listen(0, '127.0.0.1', resolve));
    const port = raw.address().port;

    await assert.rejects(
      () => connect({ host: '127.0.0.1', port, database: 'd', user: 'u', ssl: true, connectTimeoutMs: 2000 }),
      /拒绝 SSL|SSL/,
    );
    assert.equal(seenCode, 80877103, 'SSLRequest code 应为 80877103');

    for (const s of sockets) s.destroy();
    await new Promise((resolve) => raw.close(resolve));
  });

  await test('socket 中途被销毁 → pending query 全部 reject', async () => {
    const sockets = new Set();
    const raw = net.createServer(async (socket) => {
      sockets.add(socket);
      socket.on('error', () => {});
      const reader = new Reader(socket);
      try {
        await reader.nextStartup();
        socket.write(frame('R', int32(0)));
        socket.write(frame('Z', Buffer.from('I')));
        await reader.nextMessage(); // 收到 'Q'
        socket.destroy();
      } catch {
        /* ignore */
      }
    });
    await new Promise((resolve) => raw.listen(0, '127.0.0.1', resolve));
    const port = raw.address().port;

    const sess = await connect({ host: '127.0.0.1', port, database: 'd', user: 'u' });
    await assert.rejects(() => sess.query('SELECT 1'), /关闭|closed|socket|ECONNRESET/i);
    await sess.close().catch(() => {});
    for (const s of sockets) s.destroy();
    await new Promise((resolve) => raw.close(resolve));
  });

  // ───────────────── 5. PostGIS 高层 API ─────────────────
  section('5. listPostgisLayers / readPostgisLayer');

  const LAYER_FIELDS = [
    { name: 'oid', oid: 26 },
    { name: 'schema', oid: 25 },
    { name: 'name', oid: 25 },
    { name: 'geometry_column', oid: 25 },
    { name: 'geometry_type', oid: 25 },
    { name: 'srid', oid: 23 },
    { name: 'comment', oid: 25 },
    { name: 'est_rows', oid: 20 },
  ];

  const pgSrv = await startFakeServer({
    auth: 'trust',
    onQuery: (sql) => {
      // 目录查询（主路径）
      if (sql.includes('postgis_typmod_type')) {
        return [
          {
            fields: LAYER_FIELDS,
            rows: [
              ['16385', 'public', 'roads', 'geom', 'MultiLineString', '3857', '道路中心线', '120'],
              ['16386', 'public', 'poi', 'geom', 'Point', '4326', null, '8'],
            ],
            tag: 'SELECT 2',
          },
        ];
      }
      // 回退路径
      if (sql.includes('FROM geometry_columns gc')) {
        return [
          {
            fields: [
              { name: 'oid', oid: 26 },
              { name: 'schema', oid: 25 },
              { name: 'name', oid: 25 },
              { name: 'geometry_column', oid: 25 },
              { name: 'geometry_type', oid: 25 },
              { name: 'srid', oid: 23 },
              { name: 'comment', oid: 25 },
              { name: 'est_rows', oid: 20 },
            ],
            rows: [['16385', 'public', 'roads', 'geom', 'MultiLineString', '3857', null, '120']],
            tag: 'SELECT 1',
          },
        ];
      }
      // readPostgisLayer：要素查询
      if (sql.includes('ST_AsGeoJSON')) {
        return [
          {
            fields: [
              { name: '__geojson', oid: 25 },
              { name: 'id', oid: 23 },
              { name: 'name', oid: 25 },
              { name: 'geom', oid: 16385 },
            ],
            rows: [
              ['{"type":"Point","coordinates":[116.4,39.9]}', '1', '道路A', '0101000020E6100000'],
              [null, '2', '道路B', '0101000020E6100000'],
            ],
            tag: 'SELECT 2',
          },
        ];
      }
      // readPostgisLayer：SRID
      if (sql.includes('ST_SRID')) {
        return [{ fields: [{ name: 'srid', oid: 23 }], rows: [['3857']], tag: 'SELECT 1' }];
      }
      // readPostgisLayer：总数（带表别名 t）
      if (sql.includes('count(*)') && sql.includes('"public"."roads" t')) {
        if (pgSrv.state.failCount) {
          const err = new Error('canceling statement due to statement timeout');
          err.code = '57014';
          throw err;
        }
        return [{ fields: [{ name: 'n', oid: 20 }], rows: [['120']], tag: 'SELECT 1' }];
      }
      // listPostgisLayers：逐表 count
      if (sql.includes('count(*)') && sql.includes('"public"."roads"')) {
        return [{ fields: [{ name: 'n', oid: 20 }], rows: [['120']], tag: 'SELECT 1' }];
      }
      if (sql.includes('count(*)') && sql.includes('"public"."poi"')) {
        // 让 poi 的 count 失败，验证回退到 reltuples
        const err = new Error('permission denied for table poi');
        err.code = '42501';
        throw err;
      }
      return [{ fields: [{ name: 'one', oid: 23 }], rows: [['1']], tag: 'SELECT 1' }];
    },
  });

  const pgSession = await connect({ host: '127.0.0.1', port: pgSrv.port, database: 'gis', user: 'gis' });

  await test('listPostgisLayers: 列出空间表 + 精确 count', async () => {
    const layers = await listPostgisLayers(pgSession);
    assert.equal(layers.length, 2);
    assert.deepEqual(layers[0], {
      schema: 'public',
      name: 'roads',
      geometryColumn: 'geom',
      geometryType: 'MultiLineString',
      srid: 3857,
      featureCount: 120,
      comment: '道路中心线',
    });
    // poi 的 count 失败 → 回退到 reltuples(8)，且没有 comment 字段
    assert.equal(layers[1].name, 'poi');
    assert.equal(layers[1].featureCount, 8);
    assert.equal(layers[1].comment, undefined);
    assert.equal(layers[1].srid, 4326);
  });

  await test('listPostgisLayers: opts.schema 过滤拼进 SQL', async () => {
    pgSrv.state.queries.length = 0;
    await listPostgisLayers(pgSession, { schema: "wei'rd" });
    assert.match(pgSrv.state.queries[0], /n\.nspname = 'wei''rd'/);
  });

  await test('listPostgisLayers: postgis 函数缺失时回退到 geometry_columns', async () => {
    const fbSrv = await startFakeServer({
      auth: 'trust',
      onQuery: (sql) => {
        if (sql.includes('postgis_typmod_type')) {
          const err = new Error('function postgis_typmod_type(integer) does not exist');
          err.code = '42883';
          throw err;
        }
        if (sql.includes('FROM geometry_columns gc')) {
          return [
            {
              fields: LAYER_FIELDS,
              rows: [['16385', 'public', 'roads', 'geom', 'MultiLineString', '3857', null, '120']],
              tag: 'SELECT 1',
            },
          ];
        }
        return [{ fields: [{ name: 'n', oid: 20 }], rows: [['120']], tag: 'SELECT 1' }];
      },
    });
    const s = await connect({ host: '127.0.0.1', port: fbSrv.port, database: 'gis', user: 'gis' });
    const layers = await listPostgisLayers(s);
    assert.equal(layers.length, 1);
    assert.equal(layers[0].name, 'roads');
    assert.equal(layers[0].source, 'geometry_columns');
    await s.close();
    await fbSrv.close();
  });

  await test('listPostgisLayers: 两条路径都失败 → 明确提示缺 PostGIS 扩展', async () => {
    const badSrv = await startFakeServer({
      auth: 'trust',
      onQuery: () => {
        const err = new Error('relation "geometry_columns" does not exist');
        err.code = '42P01';
        throw err;
      },
    });
    const s = await connect({ host: '127.0.0.1', port: badSrv.port, database: 'gis', user: 'gis' });
    await assert.rejects(() => listPostgisLayers(s), /CREATE EXTENSION postgis/);
    await s.close();
    await badSrv.close();
  });

  await test('readPostgisLayer: 几何解析 / 剔除几何列 / total / truncated / SRID 警告', async () => {
    pgSrv.state.queries.length = 0;
    const fc = await readPostgisLayer(
      pgSession,
      { schema: 'public', name: 'roads', geometryColumn: 'geom' },
      { limit: 2, where: 'id > 0' },
    );

    assert.equal(fc.type, 'FeatureCollection');
    assert.equal(fc.features.length, 2);
    assert.equal(fc.total, 120);
    assert.equal(fc.truncated, true);
    assert.deepEqual(fc.features[0].geometry, { type: 'Point', coordinates: [116.4, 39.9] });
    assert.equal(fc.features[1].geometry, null, 'ST_AsGeoJSON 为 null 时 geometry 应为 null');
    // properties 只留非几何列
    assert.deepEqual(fc.features[0].properties, { id: 1, name: '道路A' });
    assert.equal('geom' in fc.features[0].properties, false);
    assert.equal('__geojson' in fc.features[0].properties, false);
    // SRID 3857 → 未重投影警告 + crs
    assert.ok(
      fc.warnings.some((w) => /EPSG:3857 未重投影/.test(w)),
      `应包含 SRID 警告，实际: ${JSON.stringify(fc.warnings)}`,
    );
    assert.deepEqual(fc.crs, { type: 'name', properties: { name: 'EPSG:3857' } });

    const sql = pgSrv.state.queries[0];
    assert.match(sql, /SELECT ST_AsGeoJSON\(t\."geom", 6\) AS __geojson, t\.\*/);
    assert.match(sql, /FROM "public"\."roads" t/);
    assert.match(sql, /WHERE \(id > 0\)/);
    assert.match(sql, /LIMIT 2/);
  });

  await test('readPostgisLayer: 默认 limit=1000；limit:null 时不加 LIMIT 且不截断', async () => {
    pgSrv.state.queries.length = 0;
    const withDefault = await readPostgisLayer(pgSession, { schema: 'public', name: 'roads', geometryColumn: 'geom' });
    assert.match(pgSrv.state.queries[0], /LIMIT 1000/);
    assert.equal(withDefault.truncated, true); // total 120 > 返回 2 条

    pgSrv.state.queries.length = 0;
    const unlimited = await readPostgisLayer(
      pgSession,
      { schema: 'public', name: 'roads', geometryColumn: 'geom' },
      { limit: null },
    );
    assert.doesNotMatch(pgSrv.state.queries[0], /LIMIT/);
    assert.equal(unlimited.truncated, false);
    assert.equal(unlimited.total, 120);
  });

  await test('readPostgisLayer: 总数统计失败 → 回退到已读条数并给 warning', async () => {
    pgSrv.state.failCount = true;
    try {
      const fc = await readPostgisLayer(pgSession, {
        schema: 'public',
        name: 'roads',
        geometryColumn: 'geom',
        limit: 2,
      });
      assert.equal(fc.total, fc.features.length);
      assert.equal(fc.truncated, false);
      assert.ok(
        fc.warnings.some((w) => /总数统计失败/.test(w)),
        `应包含总数统计失败警告，实际: ${JSON.stringify(fc.warnings)}`,
      );
    } finally {
      pgSrv.state.failCount = false;
    }
  });

  await test('readPostgisLayer: 参数校验', async () => {
    await assert.rejects(() => readPostgisLayer(pgSession, { schema: 'public' }), /geometryColumn/);
  });

  await pgSession.close();
  await pgSrv.close();

  // ───────────────── 汇总 ─────────────────
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`\n${'─'.repeat(56)}`);
  console.log(`结果: ${passed}/${results.length} 通过${failed ? `，${failed} 失败` : ''}`);
  if (failed) {
    for (const r of results.filter((x) => !x.ok)) console.log(`  ✗ ${r.name}: ${r.err && r.err.message}`);
    process.exitCode = 1;
  } else {
    console.log('全部通过 ✅');
  }
}

main().catch((err) => {
  console.error('测试脚本自身出错:', err);
  process.exitCode = 1;
});
