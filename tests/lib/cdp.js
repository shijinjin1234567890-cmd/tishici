'use strict';

// Minimal CDP client shared by the browser regression scripts.
function cdp(url, recordEvents) {
  const ws = new WebSocket(url);
  const events = [], listeners = [];
  let id = 0;
  ws.addEventListener('close', () => {
    for (const request of pending.values()) request.reject(new Error('CDP connection closed'));
  });
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method) {
      if (recordEvents) events.push(message);
      for (const fn of listeners) fn(message);
      return;
    }
    if (!pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const requestId = ++id;
      const timer = setTimeout(() => fail(new Error('CDP timeout: ' + method)), 20000);
      function fail(error) {
        clearTimeout(timer);
        pending.delete(requestId);
        reject(error);
      }
      pending.set(requestId, { resolve(value) { clearTimeout(timer); resolve(value); }, reject: fail });
      ws.send(JSON.stringify({ id: requestId, method, params: params || {} }));
    });
  }
  return { ready, send, events, on: fn => listeners.push(fn), close: () => ws.close() };
}

module.exports = cdp;
