// Reads the footer of a running LocalPix started with --remote-debugging-port,
// to check what the Store version shows. Prints JSON. Used by
// scripts/test-store-package.ps1.
const port = process.argv[2];

(async () => {
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      page = targets.find((t) => t.type === 'page' && t.url.startsWith('http://127.0.0.1'));
    } catch (e) { /* not up yet */ }
    if (!page) await new Promise((r) => setTimeout(r, 500));
  }
  if (!page) throw new Error('LocalPix window not found');
  await new Promise((r) => setTimeout(r, 2000)); // let the page finish starting

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const answer = new Promise((resolve) => { ws.onmessage = (m) => resolve(JSON.parse(m.data)); });
  ws.send(JSON.stringify({
    id: 1,
    method: 'Runtime.evaluate',
    params: {
      returnByValue: true,
      expression: `({
        isStoreApp: window.localpix.isStoreApp,
        footer: document.querySelector('.app-footer').innerText.replace(/\\s+/g, ' ').trim(),
        supportLinkShown: document.querySelector('#support-link a').offsetParent !== null,
        updateButtonShown: document.getElementById('update-check-btn').offsetParent !== null,
      })`,
    },
  }));
  console.log(JSON.stringify((await answer).result.result.value));
  ws.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
