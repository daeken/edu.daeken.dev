import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc8Smbus, traceToySponge } from '../rediscovering-keccak256.mjs';

test('CRC-8/SMBUS matches the standard check value', () => {
  assert.equal(crc8Smbus(new TextEncoder().encode('123456789')), 0xf4);
});

test('the CRC demo detects each possible single-bit flip of ASCII A', () => {
  const sent = 0x41;
  const expected = crc8Smbus([sent]);
  assert.equal(expected, 0xc0);
  assert.equal(crc8Smbus([0x40]), 0xc7);
  for (let bit = 0; bit < 8; bit += 1) {
    assert.notEqual(crc8Smbus([sent ^ (1 << bit)]), expected);
  }
});

test('the toy sponge absorbs into the rate and mixes all four bytes', () => {
  assert.deepEqual(traceToySponge().map(({ state }) => state), [
    [0x00, 0x00, 0x00, 0x00], // Initial state
    [0x01, 0x02, 0x00, 0x00], // XOR block 1
    [0x00, 0x01, 0x02, 0x05], // Mix
    [0x03, 0x05, 0x02, 0x05], // XOR block 2
    [0x07, 0x01, 0x00, 0x03], // Mix
    [0x07, 0x01, 0x00, 0x03], // Read
    [0x0f, 0x07, 0x02, 0x03], // Mix without input
    [0x0f, 0x07, 0x02, 0x03], // Read
  ]);
});

test('the toy squeeze can read beyond the two-byte rate by mixing again', () => {
  assert.deepEqual(traceToySponge().map(({ output }) => output), [
    [], [], [], [], [], [0x07, 0x01], [0x07, 0x01], [0x07, 0x01, 0x0f, 0x07],
  ]);
});
