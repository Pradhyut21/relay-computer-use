import { Agent } from './engine.mjs';
import { cloudPlan, HEIGHT, localPlan, requestedTarget, TARGETS, WIDTH, Workspace } from './workspace.mjs';

const element = id => document.getElementById(id);
const workspace = new Workspace(element('board'));
const instruction = element('instruction');
const backend = element('backend');
const status = element('status');
const events = element('events');
const cursor = element('cursor');
const mic = element('voice');
let agent;
let mode = 'pipeline';
let sample;
let cursorTimer;
let version = 0;

const descriptions = {
  infer: 'Planner started',
  commit: 'Instruction committed',
  applied: 'Action verified',
  stale: 'Stale action discarded',
  cancelled: 'Instruction cancelled',
  rejected: 'Action rejected',
};

function log(event, detail) {
  events.querySelector('.empty')?.remove();
  const line = document.createElement('li');
  const time = document.createElement('time');
  time.textContent = new Date().toLocaleTimeString([], { hour12: false });
  line.append(time, descriptions[event] + (detail ? ` · ${detail}` : ''));
  events.prepend(line);
  if (events.childElementCount > 30) events.lastElementChild.remove();
  if (event === 'infer') status.textContent = 'Locating station…';
}

function observe() {
  const vision = backend.value === 'cloud';
  if (sample?.revision !== workspace.revision || (vision && !sample.image)) sample = workspace.snapshot(vision);
  agent.observe(sample);
}

function connect() {
  version++;
  agent?.reset();
  const planner = backend.value === 'cloud' ? cloudPlan : (frame, text, signal) =>
    localPlan(frame, text, signal, backend.value === 'simulated' ? { action: 500, tail: 200 } : {});
  agent = new Agent({
    mode, plan: planner, emit: log, eligible: text => Boolean(requestedTarget(text)),
    execute: (action, frame) => workspace.execute(action, frame),
  });
  element('pipeline').setAttribute('aria-pressed', String(mode === 'pipeline'));
  element('sequential').setAttribute('aria-pressed', String(mode === 'sequential'));
  element('latency').textContent = '—';
  status.textContent = 'Ready for an instruction.';
  observe();
}

async function run(text) {
  if (!text.trim()) return;
  const ticket = ++version;
  const result = await agent.commit(text);
  if (ticket !== version) return;
  if (result.status === 'applied') {
    element('latency').textContent = `${result.latency.toFixed(1)} ms`;
    status.textContent = `${TARGETS[result.target].name} dispatched.`;
    cursor.style.left = `${result.x / WIDTH * 100}%`;
    cursor.style.top = `${result.y / HEIGHT * 100}%`;
    cursor.hidden = false;
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => { cursor.hidden = true; }, 1400);
    observe();
  } else {
    status.textContent = result.reason;
  }
}

element('command-form').addEventListener('submit', event => {
  event.preventDefault();
  stopVoice();
  run(instruction.value);
});
document.querySelectorAll('[data-command]').forEach(button => button.addEventListener('click', () => {
  stopVoice();
  instruction.value = button.dataset.command;
  run(instruction.value);
}));
for (const name of ['pipeline', 'sequential']) {
  element(name).addEventListener('click', () => {
    if (mode === name) return;
    stopVoice();
    mode = name;
    connect();
  });
}
backend.addEventListener('change', () => {
  stopVoice();
  connect();
});
element('shuffle').addEventListener('click', () => {
  workspace.shuffle();
  cursor.hidden = true;
  observe();
});
element('reset').addEventListener('click', () => {
  stopVoice();
  workspace.reset();
  cursor.hidden = true;
  connect();
});
element('clear').addEventListener('click', () => {
  const empty = document.createElement('li');
  empty.className = 'empty';
  empty.textContent = 'Events appear when you run a command.';
  events.replaceChildren(empty);
});

let recognition;
function stopVoice() {
  if (!recognition) return;
  const request = recognition;
  recognition = undefined;
  request.abort();
  agent.reset();
  mic.setAttribute('aria-pressed', 'false');
  mic.textContent = '◉   Use mic';
}
mic.addEventListener('click', () => {
  if (recognition) {
    stopVoice();
    status.textContent = 'Microphone stopped.';
    return;
  }
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    status.textContent = 'Speech recognition is unavailable in this browser. Type an instruction or try Chrome.';
    return;
  }
  version++;
  agent.reset();
  const request = new Recognition();
  recognition = request;
  request.lang = 'en-US';
  request.interimResults = true;
  request.onresult = event => {
    if (recognition !== request) return;
    const result = event.results[event.results.length - 1];
    const text = result[0].transcript.trim();
    instruction.value = text;
    if (result.isFinal) {
      recognition = undefined;
      request.stop();
      mic.setAttribute('aria-pressed', 'false');
      mic.textContent = '◉   Use mic';
      run(text);
    } else {
      agent.preview(text);
    }
  };
  request.onerror = event => {
    if (recognition !== request) return;
    stopVoice();
    status.textContent = `Microphone unavailable (${event.error}). You can type an instruction.`;
  };
  request.onend = () => {
    if (recognition !== request) return;
    stopVoice();
    status.textContent = 'No final command received.';
  };
  try {
    request.start();
    status.textContent = 'Listening…';
    mic.setAttribute('aria-pressed', 'true');
    mic.textContent = '■   Stop mic';
  } catch (error) {
    stopVoice();
    status.textContent = error.message;
  }
});

fetch('/api/config').then(response => response.json()).then(config => {
  if (config.vision) {
    const option = backend.querySelector('[value=cloud]');
    option.disabled = false;
    option.textContent = `OpenAI · ${config.model}`;
  }
}).catch(() => {});

connect();
setInterval(observe, 1000 / 30);
setInterval(() => {
  element('actions').textContent = agent.stats.actions;
  element('requests').textContent = agent.stats.requests;
  element('frames').textContent = agent.stats.superseded;
}, 200);
