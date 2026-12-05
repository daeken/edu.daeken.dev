import { traceKeccak256 } from './keccak-engine.mjs';

const byteHex = (byte) => byte.toString(16).padStart(2, '0');
const bytesHex = (bytes) => Array.from(bytes, byteHex).join(' ');
const byteBits = (byte) => byte.toString(2).padStart(8, '0');

// CRC-8/SMBUS: polynomial 0x07, initial value 0, no reflection, no final XOR.
export function crc8Smbus(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = ((crc << 1) ^ (crc & 0x80 ? 0x07 : 0)) & 0xff;
    }
  }
  return crc;
}

// State order is [rate a, rate b, capacity c, capacity d]. Undo the byte
// shuffle first, then undo the XOR assignments in reverse order.
function permuteToyState([a, b, c, d]) {
  const rotl1 = (byte) => ((byte << 1) | (byte >>> 7)) & 0xff;
  c ^= a;
  d ^= b;
  a ^= rotl1(d);
  b ^= rotl1(c);
  return [b, c, d, a];
}

function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const button = (textContent) => el('button', { textContent, type: 'button' });
const paragraph = (...children) => el('p', {}, ...children);
const code = (textContent) => el('code', { textContent });
const controlRow = (...children) => el('div', { className: 'control-row' }, ...children);

function live() {
  const node = el('div', {});
  node.setAttribute('role', 'status');
  return node;
}

function mountCrc(root) {
  const sent = 0x41;
  const expected = crc8Smbus([sent]);
  const formatByte = (byte) => `${byteBits(byte)} (0x${byteHex(byte)})`;
  const packet = paragraph('Sent: ', code(formatByte(sent)), ' (ASCII A). Sent CRC: ', code(formatByte(expected)));
  const verdict = live();
  verdict.className = 'crc-result';
  const reset = button('Reset');
  let flipped = null;
  const bitButtons = Array.from({ length: 8 }, (_, index) => {
    const bit = 7 - index;
    const control = button('');
    control.className = 'crc-bit';
    control.setAttribute('aria-label', `Flip bit ${bit}`);
    control.addEventListener('click', () => {
      flipped = flipped === bit ? null : bit;
      render();
    });
    return control;
  });
  const bitRow = controlRow(...bitButtons);
  bitRow.classList.add('crc-bits');
  bitRow.setAttribute('role', 'group');
  bitRow.setAttribute('aria-label', 'Received bits, most significant first');
  reset.addEventListener('click', () => {
    flipped = null;
    render();
  });

  function render() {
    const received = flipped === null ? sent : sent ^ (1 << flipped);
    const actual = crc8Smbus([received]);
    const bits = byteBits(received);
    bitButtons.forEach((control, index) => {
      control.textContent = bits[index];
      control.setAttribute('aria-pressed', String(7 - index === flipped));
    });
    verdict.replaceChildren(
      paragraph('Received: ', code(formatByte(received)), flipped === null ? '.' : ` (bit ${flipped} flipped).`),
      paragraph('Expected CRC: ', code(formatByte(expected)), ' · Actual CRC: ', code(formatByte(actual)), '.',
        ' ', el('strong', { textContent: expected === actual ? 'Match.' : 'Mismatch.' })),
    );
  }

  root.append(packet, paragraph('Flip one received bit below. The sent CRC stays fixed.'), bitRow, verdict, controlRow(reset));
  render();
}

const toyBlocks = [[0x01, 0x02], [0x03, 0x04]];

export function traceToySponge() {
  const states = [{ label: 'Initial state', state: [0, 0, 0, 0], output: [] }];
  let state = states[0].state;
  toyBlocks.forEach(([left, right], index) => {
    state = [state[0] ^ left, state[1] ^ right, ...state.slice(2)];
    states.push({ label: `XOR block ${index + 1} into the rate`, state, output: [] });
    state = permuteToyState(state);
    states.push({ label: `Mix after block ${index + 1}`, state, output: [] });
  });
  const firstPair = state.slice(0, 2);
  states.push({ label: 'Read two rate bytes', state, output: firstPair });
  state = permuteToyState(state);
  states.push({ label: 'Mix again (no input)', state, output: firstPair });
  states.push({ label: 'Read two more rate bytes', state, output: [...firstPair, ...state.slice(0, 2)] });
  return states;
}

function mountToy(root) {
  const states = traceToySponge();
  let step = 0;
  const previous = button('Back');
  const next = button('Next step');
  const reset = button('Reset');
  const status = live();
  const title = paragraph();
  const rate = code('');
  const capacity = code('');
  const output = code('');
  const stateDisplay = el('div', { className: 'sponge-state toy-state' },
    el('p', { className: 'sponge-rate' }, 'Rate: ', rate),
    el('p', { className: 'sponge-capacity' }, 'Capacity: ', capacity),
  );
  status.append(title, stateDisplay, paragraph('Output so far: ', output));

  function render() {
    const current = states[step];
    title.textContent = `Step ${step + 1} of ${states.length} · ${current.label}`;
    rate.textContent = bytesHex(current.state.slice(0, 2));
    capacity.textContent = bytesHex(current.state.slice(2));
    output.textContent = current.output.length ? bytesHex(current.output) : 'nothing read yet';
    // Keep focused buttons focusable when advancing to either end; ignore clicks there.
    previous.setAttribute('aria-disabled', String(step === 0));
    next.setAttribute('aria-disabled', String(step === states.length - 1));
  }

  previous.addEventListener('click', () => {
    if (step > 0) { step -= 1; render(); }
  });
  next.addEventListener('click', () => {
    if (step < states.length - 1) { step += 1; render(); }
  });
  reset.addEventListener('click', () => {
    step = 0;
    render();
  });
  root.append(paragraph('Input blocks (hex): ', code(bytesHex(toyBlocks[0])), ' and ', code(bytesHex(toyBlocks[1])), '.'),
    status, controlRow(previous, next, reset));
  render();
}

const stages = [
  'Before XOR', 'After XOR', 'Round 1 · after θ (theta)', 'Round 1 · after ρ (rho)',
  'Round 1 · after π (pi)', 'Round 1 · after χ (chi)', 'Round 1 · after ι (iota)', 'After round 24',
];
const finalStage = stages.length - 1;
const rateLanes = 17;

function makeLaneTable() {
  const heading = (textContent, scope) => el('th', { textContent, scope });
  const table = el('table', { className: 'lane-table' });
  const caption = table.createCaption();
  const header = table.createTHead().insertRow();
  header.append(heading('y / x', 'col'));
  for (let x = 0; x < 5; x += 1) header.append(heading(`x=${x}`, 'col'));
  const body = table.createTBody();
  const cells = [];
  for (let y = 0; y < 5; y += 1) {
    const row = body.insertRow();
    row.append(heading(`y=${y}`, 'row'));
    for (let x = 0; x < 5; x += 1) {
      const cell = row.insertCell();
      cell.dataset.part = cells.length < rateLanes ? 'rate' : 'capacity';
      cells.push(cell);
    }
  }
  const scroll = el('div', { className: 'table-scroll', tabIndex: 0 }, table);
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Scrollable lane table');
  return { scroll, caption, cells };
}

function mountKeccak(root) {
  const message = el('textarea', { id: 'discovery-message', value: 'abc', rows: 2, maxLength: 512, spellcheck: false });
  const messageLabel = el('label', { htmlFor: message.id }, 'Message (UTF-8)');
  const size = paragraph();
  const digest = el('samp', { className: 'digest' });
  const outputLanes = button('Show final output lanes');
  const block = el('select', { id: 'discovery-block' });
  const blockLabel = el('label', { htmlFor: block.id }, 'Inspect block');
  const preview = code('');
  const padding = paragraph();
  const stage = el('select', { id: 'discovery-stage' }, ...stages.map((label) => new Option(label)));
  stage.selectedIndex = 1;
  const stageLabel = el('label', { htmlFor: stage.id }, 'State snapshot');
  const { scroll, caption, cells } = makeLaneTable();
  const details = el('details', {}, el('summary', {}, 'Inspect the 25 lanes'), controlRow(stageLabel, stage), scroll);
  const zeros = Array(25).fill(0n);
  let trace;

  function renderState() {
    const index = block.selectedIndex;
    const current = trace.blocks[index];
    const incoming = index === 0 ? zeros : trace.blocks[index - 1].rounds.at(-1);
    const snapshots = [incoming, current.absorbed, ...current.steps, current.rounds.at(-1)];
    const position = stage.selectedIndex;
    const isOutput = position === finalStage && index === trace.blocks.length - 1;
    const previous = snapshots[position - 1];
    snapshots[position].forEach((lane, i) => {
      const cell = cells[i];
      cell.textContent = lane.toString(16).padStart(16, '0');
      cell.dataset.changed = String(Boolean(previous && lane !== previous[i]));
      cell.toggleAttribute('data-output', isOutput && i < 4);
    });
    caption.textContent = `Block ${index + 1} · ${stages[position]}. ` + (isOutput
      ? 'Read the four marked lanes (x=0–3 in y=0) least-significant byte first to get the digest.'
      : 'Hex 64-bit lane values; the first 17 lanes in row order are rate, the last 8 are capacity.');
  }

  function renderBlock() {
    const index = block.selectedIndex;
    const { bytes } = trace.blocks[index];
    const count = Math.min(bytes.length, trace.bytes.length - index * bytes.length);
    preview.textContent = `${bytesHex(bytes.slice(0, 8))} … ${bytesHex(bytes.slice(-8))}`;
    const ranges = `First 8 and last 8 bytes shown; … skips ${bytes.length - 16} bytes.`;
    if (count === bytes.length) {
      padding.textContent = `${ranges} This block is all message bytes.`;
    } else if (count === bytes.length - 1) {
      padding.textContent = `${ranges} Byte ${bytes.length} holds both padding markers (0x81).`;
    } else {
      padding.textContent = `${ranges} Padding starts at byte ${count + 1} (0x01) and ends at byte ${bytes.length} (0x80).`;
    }
    renderState();
  }

  function renderMessage() {
    trace = traceKeccak256(message.value);
    const total = trace.blocks.length;
    const index = Math.max(0, Math.min(block.selectedIndex, total - 1));
    size.textContent = `${trace.bytes.length} UTF-8 ${trace.bytes.length === 1 ? 'byte' : 'bytes'} → ${total} padded ${total === 1 ? 'block' : 'blocks'}`;
    digest.textContent = trace.digest;
    block.replaceChildren(...trace.blocks.map((_, i) => new Option(`Block ${i + 1} of ${total}`)));
    block.selectedIndex = index;
    renderBlock();
  }

  message.addEventListener('input', renderMessage);
  block.addEventListener('change', renderBlock);
  stage.addEventListener('change', renderState);
  outputLanes.addEventListener('click', () => {
    block.selectedIndex = trace.blocks.length - 1;
    stage.selectedIndex = finalStage;
    details.open = true;
    renderBlock();
    stage.focus();
  });

  root.append(messageLabel, message, size, paragraph('Keccak-256 digest (hex):'), digest, controlRow(outputLanes),
    controlRow(blockLabel, block), paragraph('Padded block (hex): ', preview), padding, details);
  renderMessage();
}

if (typeof document !== 'undefined') {
  for (const [id, mount] of [
    ['crc-demo', mountCrc], ['toy-sponge-demo', mountToy], ['real-keccak-demo', mountKeccak],
  ]) {
    const root = document.getElementById(id);
    if (!root) continue;
    mount(root);
    root.classList.add('explorable');
    root.hidden = false;
  }
}
