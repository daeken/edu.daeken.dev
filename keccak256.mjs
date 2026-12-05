import { traceKeccak256 } from './keccak-engine.mjs';

const byId = (id) => document.getElementById(id);
const message = byId('message');
const blockControl = byId('block');
const snapshot = byId('snapshot');
const previousStage = byId('previous-stage');
const nextStage = byId('next-stage');
const laneTable = byId('lane-table');
const laneBytes = 8;
const rateLanes = 17;
const initialState = Array(25).fill(0n);
const examples = {
  empty: '',
  unicode: 'café ☕',
  'one-left': 'a'.repeat(135),
  full: 'a'.repeat(136),
  'one-over': 'a'.repeat(137),
};

const stages = [
  ['Absorb', 'Before XOR'],
  ['Absorb', 'After XOR'],
  ['Round 1 in five steps', 'After θ (theta)'],
  ['Round 1 in five steps', 'After ρ (rho)'],
  ['Round 1 in five steps', 'After π (pi)'],
  ['Round 1 in five steps', 'After χ (chi)'],
  ['Round 1 in five steps', 'After ι (iota) · round 1 complete'],
  ...Array.from({ length: 23 }, (_, index) => ['Later rounds', `After round ${index + 2}`]),
];

let activeGroup;
for (const [group, label] of stages) {
  if (activeGroup?.label !== group) {
    activeGroup = document.createElement('optgroup');
    activeGroup.label = group;
    snapshot.append(activeGroup);
  }
  activeGroup.append(new Option(label));
}
const absorbedStage = 1;
const finalStage = stages.length - 1;
snapshot.selectedIndex = absorbedStage;

const caption = laneTable.createCaption();
caption.textContent = 'Grid of 64-bit lanes';
const header = laneTable.createTHead().insertRow();
function addHeading(row, text, scope) {
  const heading = document.createElement('th');
  heading.textContent = text;
  heading.scope = scope;
  row.append(heading);
}
addHeading(header, 'y / x', 'col');
for (let x = 0; x < 5; x += 1) addHeading(header, `x=${x}`, 'col');

const tableBody = laneTable.createTBody();
const laneCells = [];
for (let y = 0; y < 5; y += 1) {
  const row = tableBody.insertRow();
  addHeading(row, `y=${y}`, 'row');
  for (let x = 0; x < 5; x += 1) {
    const index = x + 5 * y;
    const cell = row.insertCell();
    cell.dataset.part = index < rateLanes ? 'rate' : 'capacity';
    const code = document.createElement('code');
    cell.append(code);
    laneCells.push({ cell, code });
  }
}

const byteHex = (byte) => byte.toString(16).padStart(2, '0');
const laneHex = (lane) => lane.toString(16).padStart(16, '0');
const bytesHex = (bytes) => Array.from(bytes, byteHex).join(' ');

const firstToyByte = byId('toy-first');
const toySteps = byId('toy-chain').querySelectorAll('code');
function renderToyChain() {
  let carry = 0;
  [Number.parseInt(firstToyByte.value, 16), 0x62, 0x63].forEach((input, i) => {
    const mixed = carry ^ input;
    const rotated = ((mixed << 1) & 0xff) | (mixed >> 7);
    toySteps[i].textContent = `${byteHex(carry)} XOR ${byteHex(input)} = ${byteHex(mixed)} → ${byteHex(rotated)}`;
    carry = rotated;
  });
}
firstToyByte.addEventListener('change', renderToyChain);
renderToyChain();
byId('toy-controls').hidden = false;
let trace;

function announce(id, text) {
  const status = byId(id);
  if (status.textContent !== text) status.textContent = text;
}

function renderBlock() {
  const index = blockControl.selectedIndex;
  const { bytes } = trace.blocks[index];
  const inputCount = Math.max(0, Math.min(bytes.length, trace.bytes.length - index * bytes.length));
  const start = inputCount + 1;
  const end = bytes.length;
  const intro = `Block ${index + 1} of ${trace.blocks.length} contains ${inputCount} message ${inputCount === 1 ? 'byte' : 'bytes'}.`;
  let padding;
  if (inputCount === bytes.length) {
    padding = 'There is no padding in this block.';
  } else if (start === end) {
    padding = `Byte ${end} holds both padding bits (0x81).`;
  } else {
    const zeros = start + 1 < end ? ' The bytes between them are zero.' : '';
    padding = `Padding starts at byte ${start} (0x01) and ends at byte ${end} (0x80).${zeros}`;
  }
  announce('block-summary', `${intro} ${padding}`);
  byId('byte-preview').textContent = `${bytesHex(bytes.slice(0, 8))} … ${bytesHex(bytes.slice(-3))}`;

  const groups = document.createDocumentFragment();
  for (let laneStart = 0; laneStart < bytes.length; laneStart += laneBytes) {
    const group = document.createElement('li');
    group.className = 'byte-lane';
    for (let i = laneStart; i < laneStart + laneBytes; i += 1) {
      if (i > laneStart) group.append(' ');
      const code = document.createElement('code');
      code.className = 'byte';
      if (i < inputCount) {
        code.dataset.byteKind = 'message';
      } else if (i === inputCount && i === bytes.length - 1) {
        code.dataset.byteKind = 'both';
      } else if (i === inputCount) {
        code.dataset.byteKind = 'suffix';
      } else if (i === bytes.length - 1) {
        code.dataset.byteKind = 'end';
      } else {
        code.dataset.byteKind = 'zero';
      }
      code.textContent = byteHex(bytes[i]);
      group.append(code);
    }
    groups.append(group);
  }
  byId('block-bytes').replaceChildren(groups);
}

function renderSnapshot() {
  const index = blockControl.selectedIndex;
  const stage = snapshot.selectedIndex;
  const block = trace.blocks[index];
  const incoming = index ? trace.blocks[index - 1].rounds.at(-1) : initialState;
  // The final first-round step (ι) is already the round 1 snapshot.
  const timeline = [incoming, block.absorbed, ...block.steps, ...block.rounds.slice(1)];
  const previous = timeline[stage - 1];
  const isFinal = stage === finalStage && index === trace.blocks.length - 1;
  let changed = 0;
  timeline[stage].forEach((lane, i) => {
    const { cell, code } = laneCells[i];
    const didChange = Boolean(previous && lane !== previous[i]);
    if (didChange) changed += 1;
    cell.dataset.changed = String(didChange);
    cell.toggleAttribute('data-output', isFinal && i < 4);
    code.textContent = laneHex(lane);
  });

  const label = `Block ${index + 1} · ${stages[stage][1]}`;
  caption.textContent = `${label}. Rate: first 17 cells in row order; capacity: last eight.`;
  let note;
  if (stage === 0) {
    note = index === 0 ? 'The initial state is all zeros.' : `This is the state after round 24 of block ${index}.`;
  } else {
    const comparison = `${changed} ${changed === 1 ? 'lane differs' : 'lanes differ'} from the preceding snapshot.`;
    if (stage === absorbedStage) {
      note = `${comparison} The capacity stays unchanged during XOR.`;
    } else if (isFinal) {
      note = `${comparison} The first four lanes now supply the digest.`;
    } else {
      note = comparison;
    }
  }
  announce('snapshot-status', `${label}. ${note}`);
  previousStage.disabled = stage === 0;
  nextStage.disabled = stage === finalStage;
}

function renderDigest() {
  byId('digest').textContent = trace.digest;
  const groups = document.createDocumentFragment();
  const lastState = trace.blocks.at(-1).rounds.at(-1);
  for (let x = 0; x < 4; x += 1) {
    const lane = lastState[x];
    const bytes = Array.from({ length: laneBytes }, (_, i) => Number((lane >> BigInt(i * 8)) & 0xffn));
    const item = document.createElement('li');
    const code = document.createElement('code');
    code.textContent = bytesHex(bytes);
    item.append(`(${x}, 0): `, code);
    groups.append(item);
  }
  byId('squeeze-lanes').replaceChildren(groups);
}

function selectBlock(index) {
  blockControl.selectedIndex = index;
  renderBlock();
  renderSnapshot();
}

function renderMessage() {
  trace = traceKeccak256(message.value.slice(0, message.maxLength));
  const blockCount = trace.blocks.length;
  // Keep the current block and snapshot when comparing messages, if possible.
  const index = Math.max(0, Math.min(blockControl.selectedIndex, blockCount - 1));
  announce('message-size',
    `${trace.bytes.length} UTF-8 ${trace.bytes.length === 1 ? 'byte' : 'bytes'} → ${blockCount} padded ${blockCount === 1 ? 'block' : 'blocks'}.`);
  blockControl.replaceChildren(...trace.blocks.map((_, i) => new Option(`Block ${i + 1} of ${blockCount}`, i)));
  selectBlock(index);
  renderDigest();
}

const probeMessage = byId('probe-message');
function renderProbe() {
  byId('probe-digest').textContent = traceKeccak256(probeMessage.value).digest;
}
probeMessage.addEventListener('change', renderProbe);
renderProbe();
byId('digest-probe').hidden = false;

message.addEventListener('input', () => renderMessage());
for (const button of document.querySelectorAll('[data-example]')) {
  button.addEventListener('click', () => {
    message.value = examples[button.dataset.example];
    renderMessage();
  });
}
blockControl.addEventListener('change', () => selectBlock(blockControl.selectedIndex));
snapshot.addEventListener('change', renderSnapshot);
for (const [button, offset] of [[previousStage, -1], [nextStage, 1]]) {
  button.addEventListener('click', () => {
    snapshot.selectedIndex += offset;
    renderSnapshot();
  });
}
byId('show-final-state').addEventListener('click', () => {
  snapshot.selectedIndex = finalStage;
  selectBlock(trace.blocks.length - 1);
  byId('state-heading').focus();
});

renderMessage();
for (const id of ['message-panel', 'block-panel', 'state-panel', 'digest-panel']) byId(id).hidden = false;
