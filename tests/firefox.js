// Starts headless Firefox with an extension and drives it through WebDriver BiDi.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

async function until(what, check, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${what}`);
}

async function startFirefox({ profile, extension, extensionId, extensionUuid }) {
  fs.mkdirSync(profile, { recursive: true });
  const uuids = JSON.stringify(JSON.stringify({ [extensionId]: extensionUuid }));
  fs.writeFileSync(path.join(profile, "user.js"), `user_pref("extensions.webextensions.uuids", ${uuids});\n`);

  const firefox = spawn(
    process.env.FIREFOX || "firefox",
    ["--headless", "--no-remote", "--profile", profile, "--remote-debugging-port=0", "about:blank"],
    {
      stdio: ["ignore", "ignore", "pipe"],
      // Needed by openExtensionPage. Only affects this throwaway profile.
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
    },
  );
  const exited = new Promise((resolve) => firefox.once("exit", resolve));
  const stop = async () => {
    firefox.kill();
    await exited;
  };

  try {
    let log = "";
    firefox.stderr.on("data", (data) => { log += data; });
    const endpoint = await until(
      "Firefox start", () => log.match(/WebDriver BiDi listening on (ws:\S+)/)?.[1], 25000);

    const socket = new WebSocket(`${endpoint}/session`);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const pending = new Map();
    let lastId = 0;
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.type === "error") request.reject(new Error(`${message.error}: ${message.message}`));
      else request.resolve(message.result);
    };
    const command = (method, params = {}) => new Promise((resolve, reject) => {
      pending.set(++lastId, { resolve, reject });
      socket.send(JSON.stringify({ id: lastId, method, params }));
    });

    await command("session.new", { capabilities: {} });
    await command("webExtension.install", { extensionData: { type: "path", path: extension } });

    // Runs code in the browser window itself, with full privileges.
    const evaluateInWindow = async (expression) => {
      const { contexts } = await command("browsingContext.getTree", { "moz:scope": "chrome" });
      const response = await command("script.evaluate", {
        expression, target: { context: contexts[0].context }, awaitPromise: true,
      });
      if (response.type === "exception") throw new Error(response.exceptionDetails.text);
      return response.result.value;
    };

    return {
      stop,
      async tabs() {
        return (await command("browsingContext.getTree")).contexts;
      },
      async open(url) {
        const { context } = await command("browsingContext.create", { type: "tab" });
        await command("browsingContext.navigate", { context, url, wait: "complete" });
        return context;
      },
      // Extension pages cannot be opened by a plain navigation, so the browser window does it.
      async openExtensionPage(page) {
        const url = `moz-extension://${extensionUuid}/${page}`;
        await evaluateInWindow(`gBrowser.addTrustedTab(${JSON.stringify(url)}); null`);
        const tab = await until("extension page", async () =>
          (await command("browsingContext.getTree")).contexts.find((context) => context.url === url));
        return tab.context;
      },
      close: (context) => command("browsingContext.close", { context }),
      async evaluate(context, expression) {
        const response = await command("script.evaluate", {
          expression: `(async () => JSON.stringify((await (${expression})) ?? null))()`,
          target: { context },
          awaitPromise: true,
        });
        if (response.type === "exception") throw new Error(response.exceptionDetails.text);
        return JSON.parse(response.result.value);
      },
      // captureScreenshot refuses extension pages, so the window takes the picture.
      async screenshot(url, file, { x, y, width, height }) {
        const picture = await evaluateInWindow(`(async () => {
          const tab = gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec === ${JSON.stringify(url)});
          gBrowser.selectedTab = tab;
          await new Promise((resolve) => setTimeout(resolve, 500));
          const bitmap = await tab.linkedBrowser.browsingContext.currentWindowGlobal
            .drawSnapshot(new DOMRect(${x}, ${y}, ${width}, ${height}), 2, "white");
          const canvas = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext("2d").drawImage(bitmap, 0, 0);
          return canvas.toDataURL("image/png");
        })()`);
        fs.writeFileSync(file, Buffer.from(picture.split(",")[1], "base64"));
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

module.exports = { startFirefox, until };
