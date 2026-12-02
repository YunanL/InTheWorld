import { randomUUID } from 'node:crypto';

export class Operation {
  constructor(timeoutMs = 20000, parentSignal) {
    this.id = randomUUID();
    this.controller = new AbortController();
    this.signal = parentSignal ? AbortSignal.any([parentSignal, this.controller.signal]) : this.controller.signal;
    this.deadline = Date.now() + timeoutMs;
    this.timer = setTimeout(() => this.cancel('动作超时；已撤销后续提交，物理结果需重新观察。'), timeoutMs);
    this.timer.unref?.();
    this.pending = new Set();
  }
  check() { if(Date.now() >= this.deadline && !this.signal.aborted)this.cancel('动作超时；禁止后续提交。'); this.signal.throwIfAborted(); }
  cancel(message = '动作已取消。') { if (!this.controller.signal.aborted) this.controller.abort(new Error(message)); }
  async wait(promise) {
    this.check();
    const work = Promise.resolve(typeof promise === 'function' ? promise() : promise);
    this.pending.add(work);
    work.then(() => this.pending.delete(work), () => this.pending.delete(work));
    let onAbort;
    try {
      const result = await Promise.race([work, new Promise((_, reject) => {
        onAbort = () => reject(this.signal.reason);
        this.signal.addEventListener('abort', onAbort, { once: true });
        if (this.signal.aborted) onAbort();
      })]);
      this.check();
      return result;
    } finally { if (onAbort) this.signal.removeEventListener('abort', onAbort); }
  }
  sleep(ms) {
    let timer, finish;
    const work=new Promise(resolve=>{finish=resolve;timer=setTimeout(resolve,ms)});
    return this.wait(work).finally(()=>{clearTimeout(timer);finish()});
  }
  commit(fn) { this.check(); return fn(); }
  async drain(ms = 3000) {
    if (!this.pending.size) return true;
    let timer;
    try {
      return await Promise.race([
        Promise.allSettled([...this.pending]).then(() => true),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), ms); }),
      ]);
    } finally { clearTimeout(timer); }
  }
  close() { clearTimeout(this.timer); }
}

// Used only when testing isolated actions or invoking synchronous social operations.
export const immediateOperation = {
  id: null, check() {}, wait: promise => Promise.resolve(typeof promise === 'function' ? promise() : promise),
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)), commit: fn => fn(),
};
