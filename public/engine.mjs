export const now = () => performance.now();
const normalize = text => text.trim().toLowerCase().replace(/[.!?]+$/, '');

export function wait(ms, signal) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (!ms) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export class Agent {
  constructor({ mode, plan, execute, emit = () => {}, eligible = Boolean }) {
    Object.assign(this, { mode, plan, execute, emit, eligible });
    this.stats = { observed: 0, superseded: 0, requests: 0, aborted: 0, stale: 0, actions: 0, peakInFlight: 0 };
    this.listeners = new Set();
    this.sequence = 0;
  }

  observe(frame) {
    if (!frame) return;
    if (this.frame && this.frame.id !== this.consumed) this.stats.superseded++;
    this.frame = { ...frame, id: ++this.sequence };
    this.stats.observed++;
    for (const read of this.listeners) read(this.frame);
    this.listeners.clear();
    const job = this.current;
    if (this.mode === 'pipeline' && job?.frame?.revision < frame.revision && !job.retries) {
      this.retry(job, frame.revision, 'Station layout changed');
    }
  }

  nextFrame(signal) {
    return new Promise((resolve, reject) => {
      const read = frame => {
        signal.removeEventListener('abort', abort);
        resolve(frame);
      };
      const abort = () => {
        this.listeners.delete(read);
        reject(signal.reason);
      };
      if (signal.aborted) return abort();
      this.listeners.add(read);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  interrupt(text = '') {
    if (this.current?.text === normalize(text)) return;
    this.cancel('Superseded by a newer instruction');
  }

  preview(text) {
    text = normalize(text);
    this.interrupt(text);
    if (this.mode !== 'pipeline' || this.current || this.speculated || !this.eligible(text)) return;
    this.speculated = true;
    this.start(text);
  }

  commit(text) {
    text = normalize(text);
    this.interrupt(text);
    this.speculated = false;
    const job = this.current ?? this.start(text);
    if (job.committedAt === undefined) {
      job.committedAt = now();
      this.emit('commit', text);
      if (job.error) this.finish(job, job.error);
      else if (job.action) this.apply(job);
    }
    return job.done;
  }

  cancel(reason = 'Cancelled') {
    if (this.current) this.finish(this.current, { status: 'cancelled', reason });
  }

  reset() {
    this.cancel();
    this.speculated = false;
  }

  start(text) {
    const job = { text, controller: new AbortController(), retries: 0 };
    job.done = new Promise(resolve => { job.resolve = resolve; });
    this.current = job;
    this.running ??= this.pump();
    return job;
  }

  async pump() {
    try {
      while (this.current && !this.current.action && !this.current.error) {
        const job = this.current;
        await this.infer(job);
      }
    } finally {
      this.running = undefined;
    }
  }

  async infer(job) {
    const attempt = new AbortController();
    job.attempt = attempt;
    const signal = AbortSignal.any([job.controller.signal, attempt.signal]);
    try {
      let frame = this.mode === 'pipeline' && this.frame
        ? this.frame
        : await this.nextFrame(signal);
      while (frame.revision < job.minimumRevision) frame = await this.nextFrame(signal);
      if (signal.aborted) return;
      this.consumed = frame.id;
      job.frame = frame;
      this.stats.requests++;
      this.stats.peakInFlight = 1;
      this.emit('infer', job.text);
      let action;
      for await (const part of this.plan(frame, job.text, signal)) {
        action = part;
        if (this.mode === 'pipeline') break;
      }
      if (signal.aborted || this.current !== job) return;
      if (!action) throw new Error('No matching control found');
      job.action = action;
      if (job.committedAt !== undefined) this.apply(job);
    } catch (error) {
      if (signal.aborted || this.current !== job) return;
      job.error = { status: 'rejected', reason: error.message };
      if (job.committedAt !== undefined) this.finish(job, job.error);
    }
  }

  apply(job) {
    if (this.current !== job || job.controller.signal.aborted) return;
    let result;
    try {
      result = this.execute(job.action, job.frame);
    } catch (error) {
      this.finish(job, { status: 'rejected', reason: error.message });
      return;
    }
    if (result.status === 'stale') {
      if (this.mode === 'pipeline' && !job.retries) {
        this.retry(job, result.revision, result.reason);
        return;
      }
      this.stats.stale++;
    }
    if (result.status === 'applied') this.stats.actions++;
    this.finish(job, result);
  }

  retry(job, revision, reason) {
    this.stats.stale++;
    job.retries++;
    job.action = undefined;
    job.error = undefined;
    job.minimumRevision = revision;
    job.attempt?.abort();
    this.emit('stale', reason);
    this.running ??= this.pump();
  }

  finish(job, result) {
    if (this.current !== job) return;
    this.current = undefined;
    if (result.status === 'cancelled') this.stats.aborted++;
    job.controller.abort();
    const latency = job.committedAt === undefined ? null : now() - job.committedAt;
    this.emit(result.status, result.reason ?? result.target);
    job.resolve({ ...result, latency });
  }
}
