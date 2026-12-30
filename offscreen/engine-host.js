// Offscreen document: hosts the single Stockfish worker and serves analysis
// requests from panel iframes over runtime ports.
//
// Port protocol (panel -> host):
//   { type: "analyse", id, fen, depth }
//   { type: "stop" }
// (host -> panel):
//   { type: "ready" } | { type: "error", message }
//   { type: "progress", id, snapshot } | { type: "result", id, result }

import { Engine } from "../overlay/engine.js";

const ports = new Set();
let engineError = null;
let engine = null;

function startEngine(nnue) {
  const e = new Engine(chrome.runtime.getURL("engine/stockfish-nnue-16-single.js"), {
    nnue,
    onError: (msg) => {
      if (e !== engine) return;
      if (nnue) {
        // Most likely the 40 MB net failed to load; classical eval still grades fine.
        console.warn("[engine] NNUE start failed, retrying without NNUE:", msg);
        e.terminate();
        startEngine(false);
        return;
      }
      engineError = msg;
      for (const p of ports) safePost(p, { type: "error", message: msg });
    },
    onLog: (line) => console.debug("[engine]", line),
  });
  engine = e;
  e.readyPromise.then(
    () => { if (e === engine) for (const p of ports) safePost(p, { type: "ready" }); },
    () => {}
  );
}
startEngine(true);

function safePost(port, msg) {
  try { port.postMessage(msg); } catch { ports.delete(port); }
}

// One engine, any number of tabs. Each tab has at most one request waiting; a
// newer one replaces it. Tabs take turns, so checking a whole game in one tab
// never cuts short the move you are waiting for in another.
const waiting = new Map(); // port -> request
let active = null;         // { port, id }

async function pump() {
  if (active || !waiting.size) return;
  const [port, msg] = waiting.entries().next().value;
  waiting.delete(port);
  active = { port, id: msg.id };
  // wait for whichever engine instance ends up ready (NNUE or fallback)
  while (!engine.ready && !engineError) {
    try { await engine.readyPromise; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  const result = engineError || !ports.has(port) ? null : await engine.analyse(msg.fen, msg.depth, (snapshot) =>
    safePost(port, { type: "progress", id: msg.id, snapshot })
  );
  safePost(port, { type: "result", id: msg.id, result });
  active = null;
  pump();
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "movegrade-engine") return;
  ports.add(port);
  if (engineError) safePost(port, { type: "error", message: engineError });
  else if (engine.ready) safePost(port, { type: "ready" });

  const drop = () => {
    waiting.delete(port);
    if (active && active.port === port) engine.stop();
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
