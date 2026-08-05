'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { RespParser, encodeCommand, RedisError } = require('../../src/lib/redis/client');

function parseAll(text) {
  const parser = new RespParser();
  parser.push(Buffer.from(text, 'utf8'));
  const replies = [];
  for (;;) {
    const reply = parser.next();
    if (reply === RespParser.INCOMPLETE) return replies;
    replies.push(reply);
  }
}

test('simple strings, integers and errors', () => {
  assert.deepEqual(parseAll('+OK\r\n'), ['OK']);
  assert.deepEqual(parseAll(':42\r\n'), [42]);
  assert.deepEqual(parseAll(':-1\r\n'), [-1]);

  const [error] = parseAll('-ERR unknown command\r\n');
  assert.ok(error instanceof RedisError);
  assert.match(error.message, /unknown command/);
});

test('bulk strings, including empty and null', () => {
  assert.deepEqual(parseAll('$5\r\nhello\r\n'), ['hello']);
  assert.deepEqual(parseAll('$0\r\n\r\n'), ['']);
  assert.deepEqual(parseAll('$-1\r\n'), [null]);
});

test('a bulk string may contain CRLF', () => {
  const payload = 'a\r\nb\r\n';
  assert.equal(payload.length, 6);
  assert.deepEqual(parseAll(`$6\r\n${payload}\r\n`), [payload]);
});

test('arrays, nested arrays and null arrays', () => {
  assert.deepEqual(parseAll('*2\r\n$3\r\nfoo\r\n:7\r\n'), [['foo', 7]]);
  assert.deepEqual(parseAll('*-1\r\n'), [null]);
  assert.deepEqual(parseAll('*0\r\n'), [[]]);
  assert.deepEqual(
    parseAll('*2\r\n*2\r\n:1\r\n:2\r\n$2\r\nhi\r\n'),
    [[[1, 2], 'hi']],
  );
});

test('a reply split across packets is assembled, not corrupted', () => {
  const wire = '*3\r\n$5\r\nhello\r\n:99\r\n$-1\r\n';
  const parser = new RespParser();

  for (let index = 0; index < wire.length - 1; index += 1) {
    parser.push(Buffer.from(wire[index], 'utf8'));
    assert.equal(parser.next(), RespParser.INCOMPLETE, `completed early at byte ${index}`);
  }

  parser.push(Buffer.from(wire[wire.length - 1], 'utf8'));
  assert.deepEqual(parser.next(), ['hello', 99, null]);
});

test('several replies in one packet are all returned, in order', () => {
  assert.deepEqual(parseAll('+OK\r\n:1\r\n$2\r\nhi\r\n'), ['OK', 1, 'hi']);
});

test('a partial reply leaves the buffer intact for the rest', () => {
  const parser = new RespParser();
  parser.push(Buffer.from('+FIRST\r\n$5\r\nhel', 'utf8'));

  assert.equal(parser.next(), 'FIRST');
  assert.equal(parser.next(), RespParser.INCOMPLETE);

  parser.push(Buffer.from('lo\r\n', 'utf8'));
  assert.equal(parser.next(), 'hello');
});

test('an unknown type byte is an error rather than silent nonsense', () => {
  const parser = new RespParser();
  parser.push(Buffer.from('%2\r\n', 'utf8'));
  assert.throws(() => parser.next(), /unexpected RESP type/);
});

test('commands encode as arrays of bulk strings', () => {
  assert.equal(
    encodeCommand(['XADD', 'stream', '*', 'job', '1']).toString('utf8'),
    '*5\r\n$4\r\nXADD\r\n$6\r\nstream\r\n$1\r\n*\r\n$3\r\njob\r\n$1\r\n1\r\n',
  );
});

test('command encoding is byte-length correct for multi-byte text', () => {
  const encoded = encodeCommand(['SET', 'k', 'سلام']).toString('utf8');
  assert.match(encoded, /\$8\r\nسلام\r\n$/);
  assert.equal(Buffer.byteLength('سلام', 'utf8'), 8);
});

test('binary values survive encoding', () => {
  const payload = Buffer.from([0x00, 0xff, 0x0d, 0x0a]);
  const encoded = encodeCommand(['SET', 'k', payload]);
  assert.ok(encoded.includes(payload), 'the payload was altered');
});
