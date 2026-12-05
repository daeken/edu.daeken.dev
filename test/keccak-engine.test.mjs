import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { traceKeccak256 } from '../keccak-engine.mjs';

// Digest fixtures independently verified with OpenSSL's `dgst -keccak-256`.
for (const [message, digest] of [
  ['', 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'],
  ['abc', '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45'],
  ['The quick brown fox jumps over the lazy dog', '4d741b6f1eb29cb2a9b9911c82f56fa8d73b04959d3d9d222895df6c0b28aa15'],
]) {
  test(`Keccak-256 known answer: ${JSON.stringify(message)}`, () => {
    assert.equal(traceKeccak256(message).digest, digest);
  });
}

for (const [length, suffixes, digest] of [
  [0, [0x80], 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'],
  [135, [0x81], '34367dc248bbd832f4e3e69dfaac2f92638bd0bbd18f2912ba4ef454919cf446'],
  [136, [0x61, 0x80], 'a6c4d403279fe3e0af03729caada8374b5ca54d8065329a3ebcaeb4b60aa386e'],
  [137, [0x61, 0x80], 'd869f639c7046b4929fc92a4d988a8b22c55fbadb802c0c66ebcd484f1915f39'],
  [272, [0x61, 0x61, 0x80], 'cf7fcd4f705ee749930d19ca84561a9bf62516bd90a471545fa2f49fdc7e63c8'],
]) {
  test(`padding and block chaining at ${length} bytes`, () => {
    const trace = traceKeccak256('a'.repeat(length));
    assert.equal(trace.blocks.length, suffixes.length);
    for (const [i, block] of trace.blocks.entries()) {
      const used = Math.min(136, length - 136 * i);
      const expected = new Uint8Array(136).fill(0x61, 0, used);
      if (used < 135) expected[used] = 0x01;
      expected[135] = suffixes[i];
      assert.deepEqual(block.bytes, expected);

      const before = i === 0 ? Array(25).fill(0n) : trace.blocks[i - 1].rounds[23];
      const padded = Buffer.from(expected);
      assert.deepEqual(block.absorbed, before.map((value, lane) => (
        lane < 17 ? value ^ padded.readBigUInt64LE(8 * lane) : value
      )));
    }
    assert.equal(trace.digest, digest);
  });
}

test('UTF-8 bytes, including a NUL and a multibyte character split across blocks', () => {
  const short = traceKeccak256('π🍕\0é');
  assert.deepEqual(short.bytes, Uint8Array.of(0xcf, 0x80, 0xf0, 0x9f, 0x8d, 0x95, 0, 0xc3, 0xa9));
  assert.equal(short.digest, 'dc95ad4b61f7997ecc856fc4db6fa0da3a40f39ba63bb249952ff89f7d347704');

  const split = traceKeccak256('a'.repeat(134) + '🍕');
  assert.equal(split.bytes.length, 138);
  assert.deepEqual(split.blocks[0].bytes.slice(-2), Uint8Array.of(0xf0, 0x9f));
  assert.deepEqual(split.blocks[1].bytes.slice(0, 3), Uint8Array.of(0x8d, 0x95, 0x01));
  assert.equal(split.digest, 'fe9794bbacffd6de73d76896465a321bbe45b15fcbae1674deaa24f6386b6e1a');
});

test('every block has independent 25-lane snapshots and five first-round steps', () => {
  const { blocks } = traceKeccak256('abc'.repeat(50));
  const snapshots = new Set();
  for (const block of blocks) {
    assert.equal(block.rounds.length, 24);
    assert.equal(block.steps.length, 5);
    assert.deepEqual(block.steps[4], block.rounds[0]);
    for (const snapshot of [block.absorbed, ...block.rounds, ...block.steps]) {
      assert.ok(Array.isArray(snapshot));
      assert.equal(snapshot.length, 25);
      for (const value of snapshot) {
        assert.equal(typeof value, 'bigint');
        assert.ok(value >= 0n && value < (1n << 64n));
      }
      assert.ok(!snapshots.has(snapshot));
      snapshots.add(snapshot);
    }
  }
});

test('first-round steps and all round snapshots match the XKCP reference', () => {
  const { blocks: [block] } = traceKeccak256('abc');
  const hexLane = value => value.toString(16).padStart(16, '0');
  // From XKCP d789b57c26dd7d5f628f7527c2bd006bc33b6a93, 64-bit reference
  // permutation with KeccakReference and display level 3, fed the padded
  // bytes 61 62 63 01 00 ... 80 in the rate and zeroes in the capacity.
  // Each line is row y=0 after one of θ, ρ, π, χ, ι in round zero.
  assert.deepEqual(block.steps.map(state => state.slice(0, 5).map(hexLane).join(' ')), [
    '0000000001636260 0000000001636261 8000000000000000 0000000000000000 0000000002c6c4c2',
    '0000000001636260 0000000002c6c4c2 2000000000000000 0000000000000000 0016362610000000',
    '0000000001636260 3626100000000016 0000040000000000 0000000000000000 000000b1b1308000',
    '0000040001636260 3626100000000016 000004b1b1308000 0000000000436260 362610b1b1308016',
    '0000040001636261 3626100000000016 000004b1b1308000 0000000000436260 362610b1b1308016',
  ]);
  // Compact fixtures: concatenate the 16-digit hex of every lane, in snapshot
  // order, and checksum that text with SHA-256.
  const checksum = snapshots => createHash('sha256').update(snapshots.flat().map(hexLane).join('')).digest('hex');
  assert.equal(checksum(block.steps), '95848bec2d9534fdd2e0a7dd46b7a062a9ea90deb618efde0933f9d4fb57ea26');
  assert.equal(checksum(block.rounds), '6e63c1d86ca399ab46558893fd073a6c26c8b6a72cad08b2f9bc6e1b0ecf05e7');
});
