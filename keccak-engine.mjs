// Keccak-f[1600] has 25 lanes of 64 bits. Keccak-256 exposes 17 lanes
// (1088 bits) as the rate and leaves 8 lanes (512 bits) as the capacity.
const RATE_BYTES = 136;
const DIGEST_BYTES = 32;
const LANE_MASK = (1n << 64n) - 1n;
const lane = (x, y) => x + 5 * y;

// Rotation offsets, in the same order as the lanes: each row is one y.
const ROTATION = [
   0,  1, 62, 28, 27,
  36, 44,  6, 55, 20,
   3, 10, 43, 25, 39,
  41, 45, 15, 21,  8,
  18,  2, 61, 56, 14,
];

const ROUND_CONSTANTS = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an,
  0x8000000080008000n, 0x000000000000808bn, 0x0000000080000001n,
  0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an,
  0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n,
  0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n,
  0x000000000000800an, 0x800000008000000an, 0x8000000080008081n,
  0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

function rotateLeft(value, bits) {
  const shift = BigInt(bits);
  return ((value << shift) | (value >> (64n - shift))) & LANE_MASK;
}

function theta(state) {
  // XOR each column down to a parity lane, then mix its neighbors into it.
  const parity = Array(5).fill(0n);
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 5; x++) parity[x] ^= state[lane(x, y)];
  }
  const mix = parity.map((_, x) => parity[(x + 4) % 5] ^ rotateLeft(parity[(x + 1) % 5], 1));
  return state.map((value, i) => value ^ mix[i % 5]);
}

function rho(state) {
  // Rotate the bits inside each lane, without moving the lane itself.
  return state.map((value, i) => rotateLeft(value, ROTATION[i]));
}

function pi(state) {
  // Move each whole lane to a new position in the grid.
  const moved = Array(25);
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 5; x++) moved[lane(y, (2 * x + 3 * y) % 5)] = state[lane(x, y)];
  }
  return moved;
}

function chi(state) {
  // Nonlinear row mixing: read both neighbors from the original row.
  return state.map((value, i) => {
    const x = i % 5;
    const y = Math.floor(i / 5);
    return value ^ (~state[lane((x + 1) % 5, y)] & state[lane((x + 2) % 5, y)]);
  });
}

function iota(state, roundConstant) {
  // Break symmetry by XORing a different constant into lane (0, 0).
  const next = state.slice();
  next[0] ^= roundConstant;
  return next;
}

/**
 * Trace original Keccak-256 (not SHA3-256) for a string.
 * Returns UTF-8 bytes, a trace for every padded block, and a lowercase hex digest.
 * Each block records the state after absorption, after all 24 individual rounds,
 * and after each of θ, ρ, π, χ, ι within its first round. States are separate
 * arrays of 25 unsigned BigInt lanes at index x + 5*y.
 * The caller should limit input size if needed: the trace grows with the message.
 */
export function traceKeccak256(message) {
  if (typeof message !== 'string') throw new TypeError('Expected a string');
  const bytes = new TextEncoder().encode(message);
  const blocks = [];
  let state = Array(25).fill(0n);

  // <= gives even a block-aligned message a final padding block.
  for (let offset = 0; offset <= bytes.length; offset += RATE_BYTES) {
    const chunk = bytes.subarray(offset, offset + RATE_BYTES);
    const block = new Uint8Array(RATE_BYTES);
    block.set(chunk);
    if (chunk.length < RATE_BYTES) {
      block[chunk.length] = 0x01; // Keccak's delimiter, not SHA3's 0x06.
      block[RATE_BYTES - 1] |= 0x80; // Can share the delimiter byte (0x81).
    }

    // Absorb only into the rate. A lane's first byte is its least significant.
    const view = new DataView(block.buffer);
    const absorbed = state.slice();
    for (let i = 0; i < RATE_BYTES / 8; i++) absorbed[i] ^= view.getBigUint64(8 * i, true);
    state = absorbed;

    const rounds = [];
    const steps = [];
    for (const [round, constant] of ROUND_CONSTANTS.entries()) {
      const afterTheta = theta(state);
      const afterRho = rho(afterTheta);
      const afterPi = pi(afterRho);
      const afterChi = chi(afterPi);
      state = iota(afterChi, constant);
      if (round === 0) steps.push(afterTheta, afterRho, afterPi, afterChi, state.slice());
      rounds.push(state);
    }
    blocks.push({ bytes: block, absorbed, rounds, steps });
  }

  // Squeeze 32 bytes from the final state's rate. No extra permutation needed.
  const output = new Uint8Array(DIGEST_BYTES);
  const view = new DataView(output.buffer);
  for (let i = 0; i < DIGEST_BYTES / 8; i++) view.setBigUint64(8 * i, state[i], true);
  const digest = Array.from(output, byte => byte.toString(16).padStart(2, '0')).join('');
  return { bytes, blocks, digest };
}
