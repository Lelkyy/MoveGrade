// Same interface as Engine (readyPromise, analyse(fen, depth, onProgress),
// stop(), error) but proxies to the Stockfish worker living in the
// extension's offscreen document. See offscreen/engine-host.js.

export class RemoteEngine {
  constructor({ onError } = {}) {
    this.onError = onError || (() => {});
    this.ready = false;
    this.error = null;
    this.readyPromise = new Promise((res, rej) => { this._resolveReady = res; this._rejectReady = rej; });
    this.pending = new Map(); // id -> { resolve, onProgress }
    this.nextId = 1;
    this._connect();
  }

  async _connect(attempt = 0) {
    try {
      const r = await chrome.runtime.sendMessage({ type: "movegrade:ensure-engine" });
      if (!r || !r.ok) throw new Error((r && r.error) || "no reply from background");
    } catch (e) {
      return this._fail("could not start engine host: " + e.message);
    }
    const port = chrome.runtime.connect({ name: "movegrade-engine" });
    this.port = port;
    port.onMessage.addListener((m) => { attempt = 0; this._onMessage(m); });
    port.onDisconnect.addListener(() => {
      const err = chrome.runtime.lastError;
      if (this.error || this.port !== port) return;
      this.port = null;
      for (const [, p] of this.pending) p.resolve(null);
      this.pending.clear();
      // The host page may exist before its script is listening (two tabs opened
      // together), and Chrome may close it later. Both pass; try again.
      if (attempt < 20) setTimeout(() => this._connect(attempt + 1), 100 + attempt * 50);
      else this._fail("engine host disconnected" + (err ? ": " + err.message : ""));
    });
    clearTimeout(this._startupTimer);
    if (!this.ready) this._startupTimer = setTimeout(() => {
      if (!this.ready && !this.error) this._fail("engine host did not become ready within 30s");
    }, 30000);
  }

  _fail(msg) {
    clearTimeout(this._startupTimer);
    this.error = msg;
    this.onError(msg);
    if (!this.ready) this._rejectReady(new Error(msg));
    for (const [, p] of this.pending) p.resolve(null);
    this.pending.clear();
  }

  _onMessage(m) {
    if (m.type === "ready") {
      this.ready = true;
      clearTimeout(this._startupTimer);
      this._resolveReady();
    } else if (m.type === "error") {
      this._fail(m.message);
    } else if (m.type === "progress") {
      const p = this.pending.get(m.id);
      if (p && p.onProgress) p.onProgress(m.snapshot);
    } else if (m.type === "result") {
      const p = this.pending.get(m.id);
      if (p) { this.pending.delete(m.id); p.resolve(m.result); }
    }
  }

  analyse(fen, depth, onProgress) {
    return new Promise((resolve) => {
      if (this.error) return resolve(null);
      if (!this.port) return setTimeout(() => resolve(null), 500); // reconnecting; the caller asks again
      const id = this.nextId++;
      // a newer request supersedes anything still in flight from this panel
      for (const [oldId, p] of this.pending) { p.resolve(null); this.pending.delete(oldId); }
      this.pending.set(id, { resolve, onProgress });
      this.port.postMessage({ type: "analyse", id, fen, depth });
    });
  }

  stop() {
    if (this.port && !this.error) this.port.postMessage({ type: "stop" });
  }
}
