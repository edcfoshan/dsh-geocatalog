/**
 * postgis.mjs — 零依赖 PostgreSQL 前端/后端协议(v3) 客户端 + PostGIS 空间表读取
 *
 * 只用 node:net / node:tls / node:crypto，不引入任何 npm 包（不用 pg）。
 *
 * 覆盖的协议细节：
 *   - SSLRequest(80877103) 协商 + TLS 升级（可选）
 *   - StartupMessage：protocol 196608，参数 user / database / client_encoding=UTF8 / application_name
 *   - 认证：AuthenticationOk(0) / CleartextPassword(3) / MD5Password(5) /
 *           SASL(10, SCRAM-SHA-256) + SASLContinue(11) + SASLFinal(12)
 *   - 消息帧：1 字节类型 + int32 长度(含自身)，解析 S/K/Z/E/T/D/C/N/I/A 等
 *   - 查询：Simple Query('Q')；params 非空时用 bindParams() 做安全字面量转义后内联（不使用扩展协议）
 *
 * 已知限制见文件末尾注释块。
 */

import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';

// ───────────────────────────── 常量 ─────────────────────────────

export const PROTOCOL_VERSION = 196608; // 3.0
export const DEFAULT_PORT = 5432;
export const DEFAULT_CONNECT_TIMEOUT_MS = 8000;

const SSL_REQUEST_CODE = 80877103;
const MAX_FRAME_LENGTH = 256 * 1024 * 1024;
const DEFAULT_APPLICATION_NAME = 'dsh-geocatalog';

/** 常见类型 OID（用于把文本结果转成 JS 值） */
const OID = {
  BOOL: 16,
  BYTEA: 17,
  CHAR: 18,
  INT8: 20,
  INT2: 21,
  INT4: 23,
  TEXT: 25,
  OID: 26,
  FLOAT4: 700,
  FLOAT8: 701,
  VARCHAR: 1043,
  NUMERIC: 1700,
  JSON: 114,
  JSONB: 3802,
};

const NOOP_LOGGER = { debug() {}, info() {}, warn() {}, error() {} };

// ───────────────────────── 值 → 文本 / JS 值 ─────────────────────────

/** 把 PG 返回的文本属性按 OID 转成 JS 值 */
function parseValue(text, typeOid) {
  if (text === null) return null;
  switch (typeOid) {
    case OID.BOOL:
      return text === 't' || text === 'true';
    case OID.INT2:
    case OID.INT4:
      return Number(text);
    case OID.INT8:
    case OID.OID: {
      const n = Number(text);
      return Number.isSafeInteger(n) ? n : text; // 超出安全整数范围就保留字符串，避免精度丢失
    }
    case OID.FLOAT4:
    case OID.FLOAT8: {
      const n = Number(text);
      return Number.isNaN(n) ? text : n;
    }
    case OID.NUMERIC: {
      const n = Number(text);
      return Number.isFinite(n) ? n : text;
    }
    case OID.JSON:
    case OID.JSONB:
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    default:
      return text;
  }
}

// ─────────────────────────── 字面量转义 ───────────────────────────

/**
 * 把 JS 值转成安全的 SQL 字面量。
 * - 单引号翻倍
 * - 含反斜杠时改用 E'...' 并把反斜杠自身翻倍（避免 standard_conforming_strings 差异）
 * - null → NULL，数字/布尔直接输出，Buffer → E'\\x..' bytea 字面量
 */
export function escapeLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`无法把非有限数字 ${value} 转成 SQL 字面量`);
    return String(value);
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return `'${value.toISOString()}'`;
  if (Buffer.isBuffer(value)) return `E'\\\\x${value.toString('hex')}'`;
  if (Array.isArray(value)) return `ARRAY[${value.map((v) => escapeLiteral(v)).join(', ')}]`;
  if (typeof value === 'object') return escapeLiteral(JSON.stringify(value));
  const s = String(value);
  if (s.includes('\0')) throw new Error('SQL 字面量不能包含 NUL 字符');
  if (s.includes('\\')) {
    return `E'${s.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
  }
  return `'${s.replace(/'/g, "''")}'`;
}

/** 把标识符（schema / 表名 / 列名）安全加引号 */
export function escapeIdentifier(name) {
  if (typeof name !== 'string' || name.length === 0) throw new Error('标识符必须是非空字符串');
  if (name.includes('\0')) throw new Error('标识符不能包含 NUL 字符');
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * 扫描 SQL，把字符串字面量 / 双引号标识符 / 行注释 / 块注释 / dollar-quote 原样跳过，
 * 只对裸出现的 $n 占位符调用 onPlaceholder。
 */
function scanSql(sql, onPlaceholder) {
  const out = [];
  const n = sql.length;
  let i = 0;
  while (i < n) {
    const ch = sql[i];

    // -- 行注释
    if (ch === '-' && sql[i + 1] === '-') {
      const nl = sql.indexOf('\n', i);
      const stop = nl === -1 ? n : nl + 1;
      out.push(sql.slice(i, stop));
      i = stop;
      continue;
    }

    // /* 块注释（PostgreSQL 支持嵌套） */
    if (ch === '/' && sql[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (sql[j] === '/' && sql[j + 1] === '*') {
          depth += 1;
          j += 2;
        } else if (sql[j] === '*' && sql[j + 1] === '/') {
          depth -= 1;
          j += 2;
        } else {
          j += 1;
        }
      }
      out.push(sql.slice(i, j));
      i = j;
      continue;
    }

    // 单引号字符串（E'..' 前缀时反斜杠是转义符）
    if (ch === "'") {
      const prev = sql[i - 1];
      const prev2 = sql[i - 2] ?? '';
      const isEscape = (prev === 'E' || prev === 'e') && !/[A-Za-z0-9_$]/.test(prev2);
      let j = i + 1;
      while (j < n) {
        if (isEscape && sql[j] === '\\') {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      out.push(sql.slice(i, j));
      i = j;
      continue;
    }

    // 双引号标识符
    if (ch === '"') {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === '"') {
          if (sql[j + 1] === '"') {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      out.push(sql.slice(i, j));
      i = j;
      continue;
    }

    if (ch === '$') {
      // dollar-quoted 字符串：$$..$$ 或 $tag$..$tag$
      const m = /^\$([A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end === -1 ? n : end + tag.length;
        out.push(sql.slice(i, stop));
        i = stop;
        continue;
      }
      // $n 占位符
      const pm = /^\$(\d+)/.exec(sql.slice(i));
      if (pm) {
        out.push(onPlaceholder(Number(pm[1])));
        i += pm[0].length;
        continue;
      }
    }

    out.push(ch);
    i += 1;
  }
  return out.join('');
}

/**
 * 把 $1/$2… 占位符替换成安全转义的字面量。
 * 注意：这是客户端内联，不是扩展协议绑定；只用于单次 Simple Query。
 */
export function bindParams(sql, params) {
  if (typeof sql !== 'string') throw new TypeError('sql 必须是字符串');
  const list = params ?? [];
  if (!Array.isArray(list)) throw new TypeError('params 必须是数组');
  if (list.length === 0) return sql;
  return scanSql(sql, (index) => {
    if (!Number.isInteger(index) || index < 1 || index > list.length) {
      throw new Error(`SQL 需要参数 $${index}，但只提供了 ${list.length} 个参数`);
    }
    return escapeLiteral(list[index - 1]);
  });
}

// ─────────────────────────── 协议帧工具 ───────────────────────────

const cstr = (s) => Buffer.from(`${s}\0`, 'utf8');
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

/** 组装一个带类型字节的消息帧；长度字段包含长度自身(4) */
function frame(type, ...parts) {
  const body = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(String(p), 'utf8'))));
  const head = Buffer.allocUnsafe(5);
  head.write(type, 0, 1, 'latin1');
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}

function startupPacket(cfg) {
  const params = [
    ['user', cfg.user],
    ['database', cfg.database],
    ['client_encoding', 'UTF8'],
    ['application_name', cfg.applicationName || DEFAULT_APPLICATION_NAME],
    ['DateStyle', 'ISO, YMD'],
    ['extra_float_digits', '3'],
  ];
  const parts = [int32(PROTOCOL_VERSION)];
  for (const [k, v] of params) parts.push(cstr(k), cstr(v));
  parts.push(Buffer.from([0]));
  const body = Buffer.concat(parts);
  const head = Buffer.allocUnsafe(4);
  head.writeInt32BE(body.length + 4, 0);
  return Buffer.concat([head, body]);
}

function sslRequestPacket() {
  const buf = Buffer.allocUnsafe(8);
  buf.writeInt32BE(8, 0);
  buf.writeInt32BE(SSL_REQUEST_CODE, 4);
  return buf;
}

// ───────────────────────────── 认证 ─────────────────────────────

/** MD5Password：'md5' + md5(md5(password + user) + salt) 的十六进制 */
function md5PasswordReply(password, user, salt) {
  const inner = crypto.createHash('md5').update(`${password}${user}`, 'utf8').digest('hex');
  const outer = crypto
    .createHash('md5')
    .update(Buffer.concat([Buffer.from(inner, 'utf8'), salt]))
    .digest('hex');
  return `md5${outer}`;
}

/** 'SCRAM-SHA-256' 机制列表：以 NUL 结尾的字符串序列，最后一个额外 NUL 收尾 */
function parseSaslMechanisms(body) {
  const list = [];
  let i = 0;
  while (i < body.length) {
    const end = body.indexOf(0, i);
    if (end === -1) break;
    if (end === i) break; // 空串表示列表结束
    list.push(body.toString('utf8', i, end));
    i = end + 1;
  }
  return list;
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function xorBuffers(a, b) {
  const len = Math.min(a.length, b.length);
  const out = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 1) out[i] = a[i] ^ b[i];
  return out;
}

function safeEqualBase64(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/** 解析 SCRAM 的属性串 a=b,c=d（值里可能出现 '='，按第一个 '=' 切） */
function parseScramAttributes(text) {
  const attrs = Object.create(null);
  for (const piece of String(text).split(',')) {
    const eq = piece.indexOf('=');
    if (eq === -1) continue;
    attrs[piece.slice(0, eq)] = piece.slice(eq + 1);
  }
  return attrs;
}

/**
 * 客户端 SCRAM-SHA-256（RFC 5802 / 7677）。
 * client-first : n,,n=,r=<nonce>
 * client-final : c=biws,r=<nonce+serverNonce>,p=<base64 proof>
 */
function createScramClient(password) {
  const clientNonce = crypto.randomBytes(18).toString('base64');
  const clientFirstBare = `n=,r=${clientNonce}`;
  const clientFirstMessage = `n,,${clientFirstBare}`;
  let expectedServerSignature = null;
  let finished = false;

  return {
    clientFirstMessage,
    get clientNonce() {
      return clientNonce;
    },
    get finished() {
      return finished;
    },
    /** 处理 server-first-message，返回 client-final-message */
    continueWith(serverFirst) {
      const raw = String(serverFirst).trim();
      const attrs = parseScramAttributes(raw);
      if (attrs.e) throw new Error(`SCRAM 认证失败: ${attrs.e}`);
      const nonce = attrs.r;
      const saltB64 = attrs.s;
      const iterations = Number(attrs.i);
      if (!nonce) throw new Error('服务端 SCRAM 首包缺少 nonce (r=)');
      if (!saltB64) throw new Error('服务端 SCRAM 首包缺少 salt (s=)');
      if (!Number.isFinite(iterations) || iterations < 1) throw new Error(`服务端 SCRAM 迭代次数无效: ${attrs.i}`);
      if (!nonce.startsWith(clientNonce)) throw new Error('服务端返回的 nonce 不以客户端 nonce 开头，SCRAM 握手被篡改');

      const salt = Buffer.from(saltB64, 'base64');
      const saltedPassword = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, iterations, 32, 'sha256');
      const clientKey = hmac(saltedPassword, 'Client Key');
      const storedKey = crypto.createHash('sha256').update(clientKey).digest();
      const clientFinalNoProof = `c=biws,r=${nonce}`;
      const authMessage = `${clientFirstBare},${raw},${clientFinalNoProof}`;
      const clientSignature = hmac(storedKey, authMessage);
      const clientProof = xorBuffers(clientKey, clientSignature).toString('base64');
      const serverKey = hmac(saltedPassword, 'Server Key');
      expectedServerSignature = hmac(serverKey, authMessage).toString('base64');

      return { response: `${clientFinalNoProof},p=${clientProof}` };
    },
    /** 处理 server-final-message，校验服务端签名 */
    finalize(serverFinal) {
      if (!expectedServerSignature) throw new Error('收到 SASLFinal 但尚未发送 client-final-message');
      const attrs = parseScramAttributes(String(serverFinal).trim());
      if (attrs.e) throw new Error(`SCRAM 认证失败: ${attrs.e}`);
      if (!attrs.v) throw new Error('服务端 SCRAM 终包缺少服务端签名 (v=)');
      if (!safeEqualBase64(attrs.v, expectedServerSignature)) {
        throw new Error('SCRAM 服务端签名校验失败：服务端可能不知道密码或响应被篡改');
      }
      finished = true;
      return true;
    },
  };
}

// ─────────────────────────── 消息解析 ───────────────────────────

function parseErrorResponse(body) {
  const fields = Object.create(null);
  let i = 0;
  while (i < body.length) {
    const code = body[i];
    if (code === 0) break;
    const end = body.indexOf(0, i + 1);
    const stop = end === -1 ? body.length : end;
    fields[String.fromCharCode(code)] = body.toString('utf8', i + 1, stop);
    if (end === -1) break;
    i = end + 1;
  }
  const severity = fields.V || fields.S || 'ERROR';
  const code = fields.C || 'XX000';
  const message = fields.M || '数据库返回未知错误';
  const parts = [`${message}（SQLSTATE ${code}）`];
  if (fields.D) parts.push(`详情: ${fields.D}`);
  if (fields.H) parts.push(`提示: ${fields.H}`);
  if (fields.P) parts.push(`位置: ${fields.P}`);
  if (fields.W) parts.push(`上下文: ${fields.W}`);

  const err = new Error(parts.join('；'));
  err.name = 'PostgresError';
  err.severity = severity;
  err.code = code;
  err.detail = fields.D;
  err.hint = fields.H;
  err.position = fields.P ? Number(fields.P) : undefined;
  err.where = fields.W;
  err.schema = fields.s;
  err.table = fields.t;
  err.column = fields.c;
  err.dataType = fields.d;
  err.constraint = fields.n;
  err.routine = fields.R;
  err.fields = fields;
  return err;
}

function parseParameterStatus(body) {
  const split = body.indexOf(0);
  if (split === -1) return ['', ''];
  const name = body.toString('utf8', 0, split);
  const rest = body.subarray(split + 1);
  const end = rest.indexOf(0);
  const value = rest.toString('utf8', 0, end === -1 ? rest.length : end);
  return [name, value];
}

function parseRowDescription(body) {
  const count = body.readInt16BE(0);
  const fields = [];
  let i = 2;
  for (let k = 0; k < count; k += 1) {
    const end = body.indexOf(0, i);
    const name = body.toString('utf8', i, end === -1 ? body.length : end);
    i = end + 1;
    const tableOid = body.readInt32BE(i);
    i += 4;
    const columnAttr = body.readInt16BE(i);
    i += 2;
    const typeOid = body.readInt32BE(i);
    i += 4;
    const typeLen = body.readInt16BE(i);
    i += 2;
    const typeMod = body.readInt32BE(i);
    i += 4;
    const format = body.readInt16BE(i);
    i += 2;
    fields.push({ name, tableOid, columnAttr, typeOid, typeLen, typeMod, format });
  }
  return fields;
}

function parseDataRow(body, fields) {
  const count = body.readInt16BE(0);
  const row = {};
  let i = 2;
  for (let k = 0; k < count; k += 1) {
    const len = body.readInt32BE(i);
    i += 4;
    const field = fields[k];
    const name = field ? field.name : `column${k + 1}`;
    if (len === -1) {
      row[name] = null;
    } else {
      const text = body.toString('utf8', i, i + len);
      i += len;
      row[name] = field ? parseValue(text, field.typeOid) : text;
    }
  }
  return row;
}

/** 'SELECT 12' / 'INSERT 0 1' / 'UPDATE 3' → 12 / 1 / 3；无法判断返回 null */
function parseCommandTagCount(tag) {
  if (!tag) return null;
  const m = /(\d+)\s*$/.exec(tag);
  return m ? Number(m[1]) : null;
}

// ───────────────────────────── 会话 ─────────────────────────────

/**
 * PostgisSession：单连接、串行查询（内部用 promise 链排队，避免应答交错）。
 * 你通常不需要直接 new，用 connect() 即可。
 */
export class PostgisSession {
  constructor(socket, cfg) {
    this.socket = socket;
    this.config = cfg;
    this.logger = cfg.logger || NOOP_LOGGER;

    /** ParameterStatus 字典（server_version / client_encoding …） */
    this.parameters = Object.create(null);
    /** BackendKeyData */
    this.processId = 0;
    this.secretKey = 0;
    /** 一条 NoticeResponse 的历史（最近 50 条） */
    this.notices = [];

    this._buf = Buffer.alloc(0);
    this._queue = [];
    this._waiter = null;
    this._dead = null;
    this._closed = false;
    this._chain = Promise.resolve();

    this._onData = (chunk) => this._handleChunk(chunk);
    this._onError = (err) => this._fail(err instanceof Error ? err : new Error(String(err)));
    this._onClose = () => this._fail(new Error('服务端关闭了连接'));
    socket.on('data', this._onData);
    socket.on('error', this._onError);
    socket.on('close', this._onClose);
  }

  get isClosed() {
    return this._closed || this._dead !== null;
  }

  get serverVersion() {
    return this.parameters.server_version || '';
  }

  // ── 底层读写 ──

  _write(buf) {
    if (this._dead) throw this._dead;
    if (this._closed) throw new Error('连接已关闭');
    this.socket.write(buf);
  }

  _handleChunk(chunk) {
    this._buf = this._buf.length ? Buffer.concat([this._buf, chunk]) : chunk;
    for (;;) {
      if (this._buf.length < 5) return;
      const type = String.fromCharCode(this._buf[0]);
      const len = this._buf.readInt32BE(1);
      if (len < 4 || len > MAX_FRAME_LENGTH) {
        this._fail(new Error(`协议帧长度异常: ${len}`));
        return;
      }
      if (this._buf.length < 1 + len) return;
      const body = Buffer.from(this._buf.subarray(5, 1 + len));
      this._buf = this._buf.subarray(1 + len);
      this._deliver({ type, body });
    }
  }

  _deliver(msg) {
    if (this._waiter) {
      const w = this._waiter;
      this._waiter = null;
      w.resolve(msg);
      return;
    }
    this._queue.push(msg);
  }

  _readMessage() {
    if (this._queue.length) return Promise.resolve(this._queue.shift());
    if (this._dead) return Promise.reject(this._dead);
    return new Promise((resolve, reject) => {
      this._waiter = { resolve, reject };
    });
  }

  /** socket 出错/关闭时：让所有等待者失败 */
  _fail(err) {
    if (this._dead) return;
    this._dead = err;
    this._queue.length = 0;
    if (this._waiter) {
      const w = this._waiter;
      this._waiter = null;
      w.reject(err);
    }
    this.logger.debug?.(`[postgis] 连接失效: ${err.message}`);
  }

  /** 握手：StartupMessage → 认证 → ParameterStatus/BackendKeyData → ReadyForQuery */
  async _handshake() {
    this._write(startupPacket(this.config));
    let scram = null;
    let authenticated = false;

    for (;;) {
      const msg = await this._readMessage();
      switch (msg.type) {
        case 'R': {
          const code = msg.body.readInt32BE(0);
          if (code === 0) {
            if (scram && !scram.finished) throw new Error('SCRAM 握手未完成就收到 AuthenticationOk');
            authenticated = true;
            break;
          }
          if (code === 3) {
            this.logger.debug?.('[postgis] 服务端要求明文密码（链路应已有 TLS 保护）');
            this._write(frame('p', cstr(this.config.password ?? '')));
            break;
          }
          if (code === 5) {
            const salt = msg.body.subarray(4, 8);
            if (salt.length !== 4) throw new Error('MD5 认证的 salt 长度不是 4 字节');
            this._write(frame('p', cstr(md5PasswordReply(this.config.password ?? '', this.config.user, salt))));
            break;
          }
          if (code === 10) {
            const mechanisms = parseSaslMechanisms(msg.body.subarray(4));
            if (!mechanisms.includes('SCRAM-SHA-256')) {
              throw new Error(
                `服务端只提供 SASL 机制 [${mechanisms.join(', ')}]，本客户端仅实现 SCRAM-SHA-256。` +
                  `SCRAM-SHA-256-PLUS 需要通道绑定，请改用 SCRAM-SHA-256 或提供 TLS 之外的其它认证方式。`,
              );
            }
            if (!this.config.password) throw new Error('服务端要求 SCRAM-SHA-256 认证，但连接配置没有 password');
            scram = createScramClient(this.config.password);
            const first = scram.clientFirstMessage;
            this._write(
              frame(
                'p',
                cstr('SCRAM-SHA-256'),
                int32(Buffer.byteLength(first, 'utf8')),
                Buffer.from(first, 'utf8'),
              ),
            );
            break;
          }
          if (code === 11) {
            // body = int32(code) + server-first-message（SASL 数据从第 4 字节开始）
            if (!scram) throw new Error('收到 AuthenticationSASLContinue，但尚未开始 SCRAM 协商');
            const serverFirst = msg.body.toString('utf8', 4);
            const { response } = scram.continueWith(serverFirst);
            this._write(frame('p', Buffer.from(response, 'utf8')));
            break;
          }
          if (code === 12) {
            // body = int32(code) + server-final-message
            if (!scram) throw new Error('收到 AuthenticationSASLFinal，但尚未开始 SCRAM 协商');
            scram.finalize(msg.body.toString('utf8', 4));
            break;
          }
          throw new Error(`不支持的认证方式（AuthenticationRequest code=${code}）`);
        }
        case 'S': {
          const [k, v] = parseParameterStatus(msg.body);
          this.parameters[k] = v;
          break;
        }
        case 'K': {
          this.processId = msg.body.readInt32BE(0);
          this.secretKey = msg.body.readInt32BE(4);
          break;
        }
        case 'E':
          throw parseErrorResponse(msg.body);
        case 'N': {
          const notice = parseErrorResponse(msg.body);
          this.notices.push(msg.body.toString('utf8'));
          this.logger.debug?.(`[postgis] 服务端通知: ${notice.message}`);
          break;
        }
        case 'Z': {
          if (!authenticated) throw new Error('认证尚未成功就收到 ReadyForQuery');
          return;
        }
        default:
          this.logger.debug?.(`[postgis] 握手阶段忽略消息 '${msg.type}'`);
      }
    }
  }

  // ── 查询 ──

  /**
   * 执行 SQL。params 非空时把 $1/$2… 安全转义后内联（Simple Query，不使用扩展协议）。
   * 多语句时返回**最后一个**有结果集的结果；无结果集时 rowCount 为总影响行数。
   */
  query(sql, params) {
    if (typeof sql !== 'string') throw new TypeError('query(sql) 的 sql 必须是字符串');
    const run = () => this._runQuery(sql, params);
    const p = this._chain.then(run, run); // 上一条失败也继续，但错误互不影响
    this._chain = p.then(
      () => undefined,
      () => undefined,
    );
    return p;
  }

  async _runQuery(sql, params) {
    if (this._closed) throw new Error('连接已关闭，无法执行查询');
    if (this._dead) throw this._dead;

    const text = Array.isArray(params) && params.length ? bindParams(sql, params) : sql;
    if (text.includes('\0')) throw new Error('SQL 文本不能包含 NUL 字符');

    this._pending += 1;
    try {
      this._write(frame('Q', cstr(text)));

      let fields = null;
      let fieldInfo = null;
      let rows = [];
      let lastResult = null;
      let affected = 0;
      let error = null;

      for (;;) {
        const msg = await this._readMessage();
        switch (msg.type) {
          case 'T': {
            fieldInfo = parseRowDescription(msg.body);
            fields = fieldInfo.map((f) => f.name);
            rows = [];
            break;
          }
          case 'D': {
            if (!fieldInfo) {
              this.logger.warn?.('[postgis] 收到 DataRow 但没有 RowDescription，忽略该行');
              break;
            }
            rows.push(parseDataRow(msg.body, fieldInfo));
            break;
          }
          case 'C': {
            const tag = msg.body.toString('utf8').replace(/\0.*$/s, '');
            const n = parseCommandTagCount(tag);
            if (fieldInfo) {
              lastResult = { fields, rows, rowCount: n === null ? rows.length : n, command: tag };
              lastResult.fieldInfo = fieldInfo;
              affected += lastResult.rowCount;
            } else {
              affected += n === null ? 0 : n;
              lastResult = { fields: [], rows: [], rowCount: n === null ? 0 : n, command: tag };
            }
            fields = null;
            fieldInfo = null;
            rows = [];
            break;
          }
          case 'I': {
            // EmptyQueryResponse：空 SQL
            lastResult = { fields: [], rows: [], rowCount: 0, command: '' };
            fields = null;
            fieldInfo = null;
            rows = [];
            break;
          }
          case 'E':
            error = parseErrorResponse(msg.body);
            break;
          case 'N': {
            const notice = parseErrorResponse(msg.body);
            this.notices.push(msg.body.toString('utf8'));
            if (this.notices.length > 50) this.notices.shift();
            this.logger.debug?.(`[postgis] 服务端通知: ${notice.message}`);
            break;
          }
          case 'S': {
            const [k, v] = parseParameterStatus(msg.body);
            this.parameters[k] = v;
            break;
          }
          case 'A': {
            // NotificationResponse（LISTEN/NOTIFY）：只记录
            this.logger.debug?.('[postgis] 收到异步通知，已忽略');
            break;
          }
          case 'K':
            this.processId = msg.body.readInt32BE(0);
            this.secretKey = msg.body.readInt32BE(4);
            break;
          case 'Z':
            break;
          default:
            this.logger.debug?.(`[postgis] 查询阶段忽略消息 '${msg.type}'`);
        }
        if (msg.type === 'Z') break;
      }

      if (error) throw error;
      if (lastResult) {
        const out = {
          fields: lastResult.fields,
          rows: lastResult.rows,
          rowCount: lastResult.rowCount,
          command: lastResult.command,
        };
        // fieldInfo 不参与 JSON 序列化，但内部逻辑（如识别几何列 OID）会用到
        Object.defineProperty(out, 'fieldInfo', {
          value: lastResult.fieldInfo || [],
          enumerable: false,
          configurable: true,
        });
        return out;
      }
      return { fields: [], rows: [], rowCount: affected, command: '' };
    } finally {
      this._pending -= 1;
    }
  }

  /** 发 TerminationMessage('X') 并销毁 socket */
  async close() {
    if (this._closed) return;
    this._closed = true;
    try {
      if (!this._dead) this.socket.write(frame('X'));
    } catch {
      /* 写入失败说明连接已坏，直接销毁 */
    }
    this._fail(new Error('连接已关闭'));
    this.socket.removeListener('data', this._onData);
    this.socket.removeListener('error', this._onError);
    this.socket.removeListener('close', this._onClose);
    this.socket.destroy();
    this._queue.length = 0;
  }
}

// ─────────────────────────── 连接建立 ───────────────────────────

function normalizeLogger(logger) {
  if (!logger) return NOOP_LOGGER;
  const pick = (fn) => (typeof fn === 'function' ? fn.bind(logger) : () => {});
  return { debug: pick(logger.debug), info: pick(logger.info), warn: pick(logger.warn), error: pick(logger.error) };
}

function normalizeConfig(config) {
  if (!config || typeof config !== 'object') throw new TypeError('connect(config) 需要配置对象');
  const host = config.host ? String(config.host) : '127.0.0.1';
  const port = config.port === undefined || config.port === null ? DEFAULT_PORT : Number(config.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`端口无效: ${config.port}`);
  if (!config.database) throw new Error('connect(config) 缺少 database');
  if (!config.user) throw new Error('connect(config) 缺少 user');
  const timeout = config.connectTimeoutMs === undefined ? DEFAULT_CONNECT_TIMEOUT_MS : Number(config.connectTimeoutMs);
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error(`connectTimeoutMs 必须是正数: ${config.connectTimeoutMs}`);
  return {
    host,
    port,
    database: String(config.database),
    user: String(config.user),
    password: config.password === undefined || config.password === null ? '' : String(config.password),
    ssl: config.ssl ?? false,
    connectTimeoutMs: timeout,
    applicationName: config.applicationName ? String(config.applicationName) : DEFAULT_APPLICATION_NAME,
    servername: config.servername ? String(config.servername) : undefined,
    logger: normalizeLogger(config.logger),
  };
}

function openTcp(cfg, state) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: cfg.host, port: cfg.port });
    const cleanup = () => {
      sock.removeListener('connect', onConnect);
      sock.removeListener('error', onError);
    };
    const onConnect = () => {
      cleanup();
      if (state.timedOut) {
        sock.destroy();
        reject(state.error);
        return;
      }
      sock.setNoDelay(true);
      resolve(sock);
    };
    const onError = (err) => {
      cleanup();
      sock.destroy();
      reject(err);
    };
    sock.once('connect', onConnect);
    sock.once('error', onError);
  });
}

/** 发 SSLRequest；服务端回 'S' 则升级 TLS，回 'N' 抛错 */
async function negotiateSsl(rawSocket, cfg) {
  const answer = await new Promise((resolve, reject) => {
    const onError = (err) => {
      rawSocket.removeListener('data', onData);
      reject(err);
    };
    const onData = (chunk) => {
      rawSocket.removeListener('data', onData);
      rawSocket.removeListener('error', onError);
      if (chunk.length === 0) {
        reject(new Error('SSL 协商阶段服务端关闭了连接'));
        return;
      }
      if (chunk.length > 1) rawSocket.unshift(chunk.subarray(1));
      resolve(String.fromCharCode(chunk[0]));
    };
    rawSocket.on('data', onData);
    rawSocket.once('error', onError);
    rawSocket.write(sslRequestPacket());
  });

  if (answer === 'N') throw new Error('服务端拒绝 SSL 连接（SSLRequest 返回 N），请把 ssl 设为 false');
  if (answer !== 'S') throw new Error(`SSL 协商收到未知响应: ${JSON.stringify(answer)}`);

  const tlsOptions = cfg.ssl && typeof cfg.ssl === 'object' ? { ...cfg.ssl } : { rejectUnauthorized: false };
  const servername = cfg.servername || (net.isIP(cfg.host) ? undefined : cfg.host);
  const secured = tls.connect({ ...tlsOptions, socket: rawSocket, servername });

  await new Promise((resolve, reject) => {
    const onSecure = () => {
      secured.removeListener('error', onError);
      resolve();
    };
    const onError = (err) => {
      secured.removeListener('secureConnect', onSecure);
      reject(err);
    };
    secured.once('secureConnect', onSecure);
    secured.once('error', onError);
  });

  return secured;
}

/**
 * 建立连接并返回会话对象。
 * config.ssl 可以是 true（等价 rejectUnauthorized:false）、false 或 tls.connect 选项对象。
 * 连接 + TLS + 认证整体受 connectTimeoutMs 约束，超时 reject。
 */
export async function connect(config) {
  const cfg = normalizeConfig(config);
  const state = { timedOut: false, error: null };
  let socket = null;

  const timer = setTimeout(() => {
    state.timedOut = true;
    state.error = new Error(`连接 ${cfg.host}:${cfg.port} 超时（connectTimeoutMs=${cfg.connectTimeoutMs}）`);
    if (socket) socket.destroy();
  }, cfg.connectTimeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  let session = null;
  try {
    socket = await openTcp(cfg, state);
    if (state.timedOut) throw state.error;

    socket.setKeepAlive?.(true, 10_000);
    let stream = socket;
    if (cfg.ssl) stream = await negotiateSsl(socket, cfg);
    if (state.timedOut) throw state.error;

    session = new PostgisSession(stream, cfg);
    await session._handshake();
    if (state.timedOut) throw state.error;
    cfg.logger.debug?.(`[postgis] 已连接 ${cfg.host}:${cfg.port}/${cfg.database}（${session.serverVersion}）`);
    return session;
  } catch (err) {
    try {
      socket?.destroy();
    } catch {
      /* ignore */
    }
    if (state.timedOut) throw state.error;
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    clearTimeout(timer);
  }
}

// ───────────────────────── PostGIS 元数据 ─────────────────────────

const LAYERS_SQL_PRIMARY = `SELECT c.oid, n.nspname AS schema, c.relname AS name,
       a.attname AS geometry_column,
       postgis_typmod_type(a.atttypmod) AS geometry_type,
       postgis_typmod_srid(a.atttypmod) AS srid,
       obj_description(c.oid) AS comment,
       c.reltuples::bigint AS est_rows
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.atttypid = 'geometry'::regtype AND a.attnum > 0
WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema')`;

const LAYERS_SQL_FALLBACK = `SELECT c.oid, n.nspname AS schema, c.relname AS name,
       gc.f_geometry_column AS geometry_column,
       gc.type AS geometry_type,
       gc.srid AS srid,
       obj_description(c.oid) AS comment,
       c.reltuples::bigint AS est_rows
FROM geometry_columns gc
JOIN pg_class c ON c.relname = gc.f_table_name
JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = gc.f_table_schema
WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema')`;

function toInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

/**
 * 列出所有含几何列的空间表。
 * 优先用 postgis_typmod_* 函数；若 PostGIS 函数缺失（扩展未装/版本太老）回退到 geometry_columns 视图。
 */
export async function listPostgisLayers(session, opts = {}) {
  if (!session || typeof session.query !== 'function') throw new TypeError('listPostgisLayers(session) 需要一个会话对象');
  const schemaFilter = opts.schema ? `\n  AND n.nspname = ${escapeLiteral(String(opts.schema))}` : '';

  let rows;
  let usedFallback = false;
  let primaryError = null;
  try {
    const res = await session.query(`${LAYERS_SQL_PRIMARY}${schemaFilter}\nORDER BY n.nspname, c.relname`);
    rows = res.rows;
  } catch (err) {
    primaryError = err;
    try {
      const res = await session.query(`${LAYERS_SQL_FALLBACK}${schemaFilter}\nORDER BY n.nspname, c.relname`);
      rows = res.rows;
      usedFallback = true;
    } catch (err2) {
      const e = new Error(
        `无法列出空间表：${primaryError.message}；回退到 geometry_columns 同样失败：${err2.message}。` +
          '请确认目标库已执行 CREATE EXTENSION postgis;',
      );
      e.cause = err2;
      throw e;
    }
  }

  const layers = [];
  for (const row of rows) {
    const schema = String(row.schema);
    const name = String(row.name);
    const geometryColumn = String(row.geometry_column);

    let featureCount;
    try {
      const countRes = await session.query(
        `SELECT count(*)::bigint AS n FROM ${escapeIdentifier(schema)}.${escapeIdentifier(name)}`,
      );
      featureCount = toInt(countRes.rows[0]?.n, 0);
    } catch {
      // 统计失败（权限、锁、视图等）→ 回退到 reltuples 估算值
      featureCount = Math.max(0, toInt(row.est_rows, 0));
    }

    const layer = {
      schema,
      name,
      geometryColumn,
      geometryType: row.geometry_type == null ? 'GEOMETRY' : String(row.geometry_type),
      srid: toInt(row.srid, 0),
      featureCount,
    };
    if (row.comment != null && String(row.comment).length > 0) layer.comment = String(row.comment);
    if (usedFallback) layer.source = 'geometry_columns';
    layers.push(layer);
  }

  return layers;
}

/**
 * 读取一个空间表为 GeoJSON FeatureCollection。
 *
 * 注意：
 *   - 几何用 ST_AsGeoJSON(geom, 6)，SRID ≠ 4326 时不会重投影，只给 warning + crs 字段；
 *   - t.* 里除主几何列外、类型 OID 与主几何列相同的其它几何列也会被剔除（避免 properties 里出现 WKB hex）；
 *   - opts.where 是**原样拼进 SQL** 的过滤片段，调用方需自行保证安全。
 */
export async function readPostgisLayer(session, layer, opts = {}) {
  if (!session || typeof session.query !== 'function') throw new TypeError('readPostgisLayer(session) 需要一个会话对象');
  if (!layer || !layer.schema || !layer.name || !layer.geometryColumn) {
    throw new Error('readPostgisLayer 需要 { schema, name, geometryColumn }');
  }

  const schema = escapeIdentifier(String(layer.schema));
  const table = escapeIdentifier(String(layer.name));
  const geom = escapeIdentifier(String(layer.geometryColumn));
  const whereRaw = opts.where === undefined || opts.where === null ? '' : String(opts.where).trim();
  const whereSql = whereRaw ? `\nWHERE (${whereRaw})` : '';

  const limitInput = opts.limit === undefined ? 1000 : opts.limit;
  const unlimited = limitInput === null || limitInput === Infinity || Number(limitInput) <= 0;
  const limit = unlimited ? 0 : Math.trunc(Number(limitInput));
  if (!unlimited && (!Number.isFinite(limit) || limit <= 0)) throw new Error(`limit 无效: ${opts.limit}`);
  const limitSql = unlimited ? '' : `\nLIMIT ${limit}`;

  const warnings = [];
  const fromSql = `FROM ${schema}.${table} t${whereSql}`;

  const sql = `SELECT ST_AsGeoJSON(t.${geom}, 6) AS __geojson, t.*\n${fromSql}${limitSql}`;
  const res = await session.query(sql);

  // 识别所有几何列（同名 + 同类型 OID）
  const info = res.fieldInfo || [];
  const geomTypeOids = new Set();
  for (const f of info) {
    if (f.name === '__geojson') continue;
    if (f.name === String(layer.geometryColumn)) geomTypeOids.add(f.typeOid);
  }
  const geomColumns = new Set([String(layer.geometryColumn)]);
  for (const f of info) {
    if (f.name === '__geojson') continue;
    if (geomTypeOids.has(f.typeOid)) geomColumns.add(f.name);
  }

  const features = [];
  for (const row of res.rows) {
    const rawGeo = row.__geojson;
    let geometry = null;
    if (rawGeo !== null && rawGeo !== undefined && rawGeo !== '') {
      try {
        geometry = typeof rawGeo === 'string' ? JSON.parse(rawGeo) : rawGeo;
      } catch {
        warnings.push(`要素几何解析失败，已置为 null（${String(rawGeo).slice(0, 40)}…）`);
        geometry = null;
      }
    }
    const properties = {};
    for (const key of Object.keys(row)) {
      if (key === '__geojson') continue;
      if (geomColumns.has(key)) continue;
      properties[key] = row[key];
    }
    features.push({ type: 'Feature', geometry, properties });
  }

  // 总数（独立查询，失败不影响要素返回）
  let total = features.length;
  try {
    const countRes = await session.query(`SELECT count(*)::bigint AS n\n${fromSql}`);
    total = toInt(countRes.rows[0]?.n, features.length);
  } catch (err) {
    warnings.push(`总数统计失败，使用已读取条数 ${features.length}：${err.message}`);
  }

  // SRID 检测：取第一条记录的几何 SRID
  let srid = 0;
  if (features.length > 0) {
    try {
      const sridRes = await session.query(`SELECT ST_SRID(t.${geom})::int4 AS srid\n${fromSql}\nLIMIT 1`);
      srid = toInt(sridRes.rows[0]?.srid, 0);
    } catch (err) {
      warnings.push(`无法确定坐标系 SRID：${err.message}`);
    }
  }

  const result = {
    type: 'FeatureCollection',
    features,
    total,
    truncated: !unlimited && total > features.length,
    warnings,
  };

  if (srid && srid !== 4326) {
    warnings.push(`坐标系 EPSG:${srid} 未重投影，坐标值为原始 CRS 数值（非 WGS84 经纬度）`);
    result.crs = { type: 'name', properties: { name: `EPSG:${srid}` } };
  }

  return result;
}

// ─────────────────────────── 连接串解析 ───────────────────────────

/**
 * 解析 postgres://user:pass@host:5432/db?sslmode=require
 * 支持 postgres:// 与 postgresql://；sslmode=require|verify-ca|verify-full → ssl:true。
 * 也认 connect_timeout（秒）与 application_name。
 */
export function parseConnString(dsn) {
  if (typeof dsn !== 'string' || dsn.trim() === '') throw new TypeError('parseConnString 需要一个非空连接串');
  let url;
  try {
    url = new URL(dsn.trim());
  } catch {
    throw new Error(`连接串格式无效（应为 postgres://user:pass@host:port/db）: ${dsn}`);
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(`连接串协议必须是 postgres:// 或 postgresql://，收到 ${url.protocol}`);
  }

  const config = {
    host: url.hostname || '127.0.0.1',
    port: url.port ? Number(url.port) : DEFAULT_PORT,
    database: decodeURIComponent(url.pathname.replace(/^\/+/, '')),
    user: url.username ? decodeURIComponent(url.username) : 'postgres',
    password: url.password ? decodeURIComponent(url.password) : '',
  };
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error(`连接串端口无效: ${url.port}`);
  }

  const sslmode = url.searchParams.get('sslmode');
  if (sslmode) config.sslmode = sslmode.toLowerCase();
  config.ssl = ['require', 'verify-ca', 'verify-full', 'prefer', 'allow'].includes(String(config.sslmode || '').toLowerCase());

  const timeout = url.searchParams.get('connect_timeout');
  if (timeout !== null) {
    const seconds = Number(timeout);
    if (Number.isFinite(seconds) && seconds > 0) config.connectTimeoutMs = Math.round(seconds * 1000);
  }
  const appName = url.searchParams.get('application_name');
  if (appName) config.applicationName = appName;

  return config;
}

/*
 * 已知限制
 * ─────────
 * 1. 只用 Simple Query（'Q'）；params 走客户端字面量转义内联，不是扩展协议绑定，
 *    因此无法传 bytea 二进制参数 / 类型化数组 / 不走 prepared statement 缓存。
 * 2. 不支持 COPY（CopyInResponse / CopyOutResponse / CopyData 会被忽略并报错），
 *    不支持 LISTEN/NOTIFY 长连接（NotificationResponse 只记日志）。
 * 3. 不支持 SSL 证书校验定制（只支持 ssl:true 的 rejectUnauthorized:false，
 *    或直接传 tls.connect 选项对象自行控制；不做 sslmode=verify-full 的 hostname 校验逻辑）。
 * 4. 只实现 SCRAM-SHA-256；SCRAM-SHA-256-PLUS（通道绑定）直接报错。
 * 5. 多语句返回最后一个结果集；不保留中间结果。
 * 6. 不重投影，SRID ≠ 4326 只给 warnings + crs。
 * 7. 单连接、查询串行执行；没有连接池（池化交给调用方）。
 */
