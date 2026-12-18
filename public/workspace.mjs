import { wait } from './engine.mjs';

export const WIDTH = 800;
export const HEIGHT = 450;
export const TARGETS = {
  lake: { name: 'Lake', color: '#62e9b4', rgb: [98, 233, 180], detail: 'READY', tag: 'LK' },
  ember: { name: 'Ember', color: '#ff9b7a', rgb: [255, 155, 122], detail: 'READY', tag: 'EM' },
  iris: { name: 'Iris', color: '#bfb0ff', rgb: [191, 176, 255], detail: 'READY', tag: 'IR' },
  solar: { name: 'Solar', color: '#ffe18a', rgb: [255, 225, 138], detail: 'READY', tag: 'SL' },
};

function label(ctx, text, x, y, font, color) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function box(ctx, x, y, w, h, radius, fill, border) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (border) {
    ctx.strokeStyle = border;
    ctx.stroke();
  }
}

export class Workspace {
  constructor(canvas) {
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.order = Object.keys(TARGETS);
    this.active = new Set();
    this.revision = 0;
    this.draw();
  }

  shuffle() {
    this.order.unshift(this.order.pop());
    this.revision++;
    this.draw();
  }

  reset() {
    this.order = Object.keys(TARGETS);
    this.active.clear();
    this.last = undefined;
    this.revision++;
    this.draw();
  }

  controls() {
    return this.order.map((target, i) => ({
      target, x: 48 + (i % 2) * 360, y: 154 + Math.floor(i / 2) * 115, w: 344, h: 98,
    }));
  }

  draw() {
    const ctx = this.ctx;
    ctx.fillStyle = '#15181e';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = '#1b1f27';
    ctx.fillRect(0, 0, WIDTH, 42);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(19 + i * 13, 21, 3.5, 0, 2 * Math.PI);
      ctx.fillStyle = '#697180';
      ctx.fill();
    }
    label(ctx, 'relay / workspace', 326, 26, '13px ui-monospace, monospace', '#a3a9b5');
    label(ctx, 'Dispatch board', 48, 104, '600 32px system-ui', '#f1f2f1');
    label(ctx, 'Select a station to dispatch it.', 49, 130, '15px system-ui', '#9da5b4');
    for (const { target, x, y, w, h } of this.controls()) {
      const item = TARGETS[target];
      const active = this.active.has(target);
      box(ctx, x, y, w, h, 10, active ? '#232c2b' : '#1e232c', active ? '#4e7868' : '#363e4a');
      box(ctx, x + 16, y + 20, 46, 46, 8, '#313843');
      label(ctx, item.tag, x + 29, y + 49, '600 14px ui-monospace, monospace', '#f1f2f1');
      label(ctx, item.name, x + 77, y + 38, '600 19px system-ui', '#f1f2f1');
      label(ctx, active ? 'DISPATCHED' : item.detail, x + 78, y + 62, '11px ui-monospace, monospace', '#a2aab9');
      ctx.beginPath();
      ctx.arc(x + w - 29, y + 39, 8, 0, 2 * Math.PI);
      ctx.fillStyle = item.color;
      ctx.fill();
    }
    label(ctx, this.last ? `Last dispatched · ${TARGETS[this.last].name}` : 'Awaiting dispatch', 48, 415, '14px ui-monospace, monospace', '#a2aab9');
    label(ctx, `${this.active.size} / 4 dispatched`, 610, 415, '14px ui-monospace, monospace', '#a2aab9');
  }

  snapshot(vision = false) {
    return {
      revision: this.revision,
      pixels: this.ctx.getImageData(0, 0, WIDTH, HEIGHT),
      image: vision ? this.canvas.toDataURL('image/jpeg', 0.85) : undefined,
    };
  }

  execute(action, frame) {
    if (frame.revision !== this.revision) return { status: 'stale', reason: 'Station layout changed', revision: this.revision };
    const { target, x, y } = action;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { status: 'rejected', reason: 'Invalid click coordinates' };
    const hit = this.controls().find(control =>
      x >= control.x && x < control.x + control.w && y >= control.y && y < control.y + control.h);
    if (!hit || hit.target !== target) return { status: 'rejected', reason: 'Coordinates missed the requested station' };
    this.active.add(target);
    this.last = target;
    this.revision++;
    this.draw();
    return { status: 'applied', target, x, y };
  }
}

export function requestedTarget(text) {
  const normalized = text.toLowerCase().replace(/[.!?]+$/, '').trim();
  const correction = normalized.split(/\b(?:actually|instead choose|make that|no,)\s+/).at(-1).trim();
  const pairs = correction.match(/^(?:(?:please )?(?:click(?: on)?|select|dispatch|activate|open) )?(?:the )?(lake|ember|iris|solar)(?: station)?(?: please)?$/);
  return pairs?.[1];
}

export async function* localPlan(frame, text, signal, delay = {}) {
  const target = requestedTarget(text);
  if (!target) return;
  await wait(delay.action, signal);
  const { data, width, height } = frame.pixels;
  const [r, g, b] = TARGETS[target].rgb;
  let xSum = 0;
  let ySum = 0;
  let hits = 0;
  for (let y = 2; y < height; y += 3) {
    for (let x = 2; x < width; x += 3) {
      const i = (y * width + x) * 4;
      if (data[i] === r && data[i + 1] === g && data[i + 2] === b) {
        xSum += x;
        ySum += y;
        hits++;
      }
    }
  }
  if (hits > 6) yield { target, x: Math.round(xSum / hits), y: Math.round(ySum / hits) };
  await wait(delay.tail, signal);
}

export async function* cloudPlan(frame, text, signal) {
  const target = requestedTarget(text);
  if (!target) return;
  const response = await fetch('/api/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ image: frame.image, target }),
  });
  if (!response.ok) throw new Error((await response.json()).error ?? 'Vision request failed');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.error) throw new Error(event.error);
        if (event.action) yield { ...event.action, target };
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
