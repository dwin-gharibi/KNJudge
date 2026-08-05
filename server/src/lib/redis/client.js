'use strict';

const net = require('node:net');
const tls = require('node:tls');
const { EventEmitter } = require('node:events');

const CRLF = '\r\n';

class RedisError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RedisError';
  }
}

function encodeCommand(args) {
  const parts = [Buffer.from(`*${args.length}${CRLF}`, 'utf8')];
  for (const arg of args) {
    const value = Buffer.isBuffer(arg) ? arg : Buffer.from(String(arg), 'utf8');
    parts.push(Buffer.from(`$${value.length}${CRLF}`, 'utf8'), value, Buffer.from(CRLF, 'utf8'));
  }
  return Buffer.concat(parts);
}

class RespParser {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
  }

  next() {
    const result = this.parseAt(0);
    if (result === RespParser.INCOMPLETE) return RespParser.INCOMPLETE;
    this.buffer = this.buffer.subarray(result.offset);
    return result.value;
  }

  parseAt(start) {
    if (start >= this.buffer.length) return RespParser.INCOMPLETE;

    const type = this.buffer[start];
    const lineEnd = this.buffer.indexOf('\r\n', start, 'utf8');
    if (lineEnd === -1) return RespParser.INCOMPLETE;

    const line = this.buffer.toString('utf8', start + 1, lineEnd);
    const after = lineEnd + 2;

    switch (type) {
      case 0x2b:
        return { value: line, offset: after };

      case 0x2d:
        return { value: new RedisError(line), offset: after };

      case 0x3a:
        return { value: Number(line), offset: after };

      case 0x24: {
        const length = Number(line);
        if (length === -1) return { value: null, offset: after };
        const end = after + length;
        if (this.buffer.length < end + 2) return RespParser.INCOMPLETE;
        return { value: this.buffer.toString('utf8', after, end), offset: end + 2 };
      }

      case 0x2a: {
        const count = Number(line);
        if (count === -1) return { value: null, offset: after };
        const items = [];
        let offset = after;
        for (let index = 0; index < count; index += 1) {
          const item = this.parseAt(offset);
          if (item === RespParser.INCOMPLETE) return RespParser.INCOMPLETE;
          items.push(item.value);
          offset = item.offset;
        }
        return { value: items, offset };
      }

      default:
        throw new RedisError(`unexpected RESP type byte 0x${type.toString(16)}`);
    }
  }
}

RespParser.INCOMPLETE = Symbol('incomplete');

class RedisClient extends EventEmitter {
  constructor(url, { connectTimeoutMs = 10_000 } = {}) {
    super();
    const parsed = new URL(url);

    this.host = parsed.hostname || '127.0.0.1';
    this.port = Number(parsed.port) || 6379;
    this.password = parsed.password ? decodeURIComponent(parsed.password) : null;
    this.username = parsed.username ? decodeURIComponent(parsed.username) : null;
    this.database = parsed.pathname && parsed.pathname.length > 1
      ? Number(parsed.pathname.slice(1))
      : 0;
    this.secure = parsed.protocol === 'rediss:';
    this.connectTimeoutMs = connectTimeoutMs;

    this.socket = null;
    this.parser = new RespParser();
    this.pending = [];
    this.ready = false;
    this.closing = false;
  }

  connect() {
    if (this.ready) return Promise.resolve(this);
    if (this.connecting) return this.connecting;

    this.connecting = new Promise((resolve, reject) => {
      const options = { host: this.host, port: this.port };
      const socket = this.secure ? tls.connect(options) : net.connect(options);

      socket.setNoDelay(true);
      socket.setTimeout(0);

      const onError = (error) => {
        this.ready = false;
        this.connecting = null;
        this.failPending(error);
        if (!this.closing) this.emit('error', error);
        reject(error);
      };

      const timer = setTimeout(() => {
        socket.destroy();
        onError(new RedisError(`could not connect to ${this.host}:${this.port} within ${this.connectTimeoutMs} ms`));
      }, this.connectTimeoutMs);

      socket.once(this.secure ? 'secureConnect' : 'connect', async () => {
        clearTimeout(timer);
        this.socket = socket;
        this.ready = true;

        try {
          if (this.password) {
            await this.command(this.username ? ['AUTH', this.username, this.password] : ['AUTH', this.password]);
          }
          if (this.database > 0) await this.command(['SELECT', String(this.database)]);
          this.connecting = null;
          this.emit('ready');
          resolve(this);
        } catch (error) {
          onError(error);
        }
      });

      socket.on('data', (chunk) => this.onData(chunk));
      socket.on('error', onError);
      socket.on('close', () => {
        this.ready = false;
        this.connecting = null;
        this.failPending(new RedisError('the Redis connection closed'));
        if (!this.closing) this.emit('close');
      });
    });

    return this.connecting;
  }

  onData(chunk) {
    this.parser.push(chunk);
    for (;;) {
      let reply;
      try {
        reply = this.parser.next();
      } catch (error) {
        this.failPending(error);
        this.socket?.destroy();
        return;
      }
      if (reply === RespParser.INCOMPLETE) return;

      const waiter = this.pending.shift();
      if (!waiter) continue;
      if (reply instanceof RedisError) waiter.reject(reply);
      else waiter.resolve(reply);
    }
  }

  failPending(error) {
    const waiting = this.pending;
    this.pending = [];
    for (const waiter of waiting) waiter.reject(error);
  }

  command(args) {
    if (!this.socket || this.socket.destroyed) {
      return Promise.reject(new RedisError('not connected to Redis'));
    }
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.socket.write(encodeCommand(args), (error) => {
        if (error) {
          const index = this.pending.findIndex((waiter) => waiter.reject === reject);
          if (index !== -1) this.pending.splice(index, 1);
          reject(error);
        }
      });
    });
  }

  async quit() {
    this.closing = true;
    if (this.socket && !this.socket.destroyed) {
      await this.command(['QUIT']).catch(() => {});
      this.socket.destroy();
    }
    this.ready = false;
  }

  async ping() {
    return (await this.command(['PING'])) === 'PONG';
  }
}

module.exports = { RedisClient, RespParser, RedisError, encodeCommand };
