// Minimal client for the Vesper extension bridge (postMessage RPC to the host).
// Load with a classic <script src="vesper.js"> tag; it defines window.vesper and window.vesperTheme.
(function () {
  let seq = 0;
  const pending = new Map();
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (m && m.vesper === 1 && pending.has(m.id)) {
      const done = pending.get(m.id);
      pending.delete(m.id);
      m.error ? done.reject(new Error(m.error)) : done.resolve(m.result);
    }
  });
  window.vesper = function (method, params) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      parent.postMessage({ vesper: 1, id, method, params: params || {} }, "*");
    });
  };
  window.vesperTheme = async function () {
    const th = await window.vesper("theme.get");
    for (const [k, v] of Object.entries(th)) document.documentElement.style.setProperty("--" + k, v);
  };
})();
