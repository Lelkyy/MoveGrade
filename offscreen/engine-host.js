// Offscreen document: hosts the Stockfish workers and serves analysis requests
// from panel iframes over runtime ports.
//
// Port protocol (panel -> host):
//   { type: "analyse", id, fen, depth }
//   { type: "stop" }
// (host -> panel):
//   { type: "ready" } | { type: "error", message }
//   { type: "progress", id, snapshot } | { type: "result", id, result }

import { Engine } from "../overlay/engine.js";

const ports = new Set();
// The first engine starts at once. A second one starts the first time two
// requests are waiting, which is when a whole game is being checked; it needs
// its own copy of the 40 MB net, so it stays off until then.
const MOST = (navigator.hardwareConcurrency || 2) >= 4 ? 2 : 1;
const slots = [];
let engineError = null;

function safePost(port, msg) {
  try { port.postMessage(msg); } catch { ports.delete(port); }
}

function addSlot() {
  const slot = { engine: null, active: null, dead: false };
  const main = slots.length === 0;
  const start = (nnue) => {
    const e = new Engine(chrome.runtime.getURL("engine/stockfish-nnue-16-single.js"), {
      nnue,
      onError: (msg) => {
        if (e !== slot.engine) return;
        if (nnue && main) {
          // Most likely the net failed to load; classical eval still grades fine.
          console.warn("[engine] NNUE start failed, retrying without NNUE:", msg);
          e.terminate();
          start(false);
          return;
        }
        slot.dead = true;
        if (!main) return; // the first engine carries on alone
        engineError = msg;
        for (const p of ports) safePost(p, { type: "error", message: msg });
      },
      onLog: (line) => console.debug("[engine]", line),
    });
    slot.engine = e;
    e.readyPromise.then(() => {
      if (e !== slot.engine) return;
      if (main) for (const p of ports) safePost(p, { type: "ready" });
      pump();
    }, () => {});
  };
  slots.push(slot);
  start(true);
}

// Any number of tabs share the engines. Each port has at most one request
// waiting; a newer one replaces it. Ports take turns, so checking a whole game
// in one tab never cuts short the move you are waiting for in another.
const waiting = new Map(); // port -> request

function pump() {
  if (engineError) {
    for (const [port, msg] of waiting) safePost(port, { type: "result", id: msg.id, result: null });
    waiting.clear();
    return;
  }
  for (const slot of slots) if (waiting.size && !slot.active && !slot.dead && slot.engine.ready) serve(slot);
  if (waiting.size && slots.length < MOST && slots.every((s) => s.engine.ready)) addSlot();
}

async function serve(slot) {
  const [port, msg] = waiting.entries().next().value;
  waiting.delete(port);
  slot.active = { port, id: msg.id };
  const result = await slot.engine.analyse(msg.fen, msg.depth, (snapshot) => safePost(port, { type: "progress", id: msg.id, snapshot }));
  safePost(port, { type: "result", id: msg.id, result });
  slot.active = null;
  pump();
}

addSlot();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "movegrade-engine") return;
  ports.add(port);
  if (engineError) safePost(port, { type: "error", message: engineError });
  else if (slots[0].engine.ready) safePost(port, { type: "ready" });

  const drop = () => {
    waiting.delete(port);
    for (const s of slots) if (s.active && s.active.port === port) s.engine.stop();
  };
  port.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === "stop") drop();
    if (msg.type === "analyse") {
      drop();
      waiting.set(port, msg);
      pump();
    }
  });
  port.onDisconnect.addListener(() => {
    ports.delete(port);
    drop();
  });
});
