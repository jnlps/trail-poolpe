"use strict";

(() => {
  const HOST_ID = "trail-poolpe";
  // In Firefox, content.fetch sends the request as the page would, with its session.
  const pageFetch =
    typeof content !== "undefined" && content.fetch ? content.fetch.bind(content) : fetch;

  const STYLE = `
    .box { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; display: grid; gap: 8px;
      width: 250px; padding: 12px; border-radius: 12px; background: #fff; color: #1d2b23;
      box-shadow: 0 4px 20px #0004; font: 14px/1.4 system-ui, sans-serif; }
    button { font: inherit; padding: 9px 12px; border-radius: 8px; cursor: pointer;
      border: 1px solid #1f7a4d; background: #fff; color: #17603c; }
    button.primary { background: #1f7a4d; color: #fff; font-weight: 600; }
    button.quiet { padding: 2px; border-color: transparent; color: #56655c; font-size: 13px;
      text-decoration: underline; }
    button:disabled { opacity: .55; cursor: wait; }
    button:focus-visible { outline: 3px solid #8fd0ae; }
    p { margin: 0; } p:empty { display: none; } p.error { color: #a3261b; }`;

  // After an update of the extension, the panel of the previous version is still in the page.
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement("div");
  host.id = HOST_ID;
  const style = document.createElement("style");
  style.textContent = STYLE;
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const buttons = document.createElement("div");
  buttons.style.display = "contents";
  const box = document.createElement("div");
  box.className = "box";
  box.append(status, buttons);
  host.attachShadow({ mode: "open" }).append(style, box);

  let settings = { language: "en", defaultDevice: null, devices: [] };
  let route = null;
  // view: "ready", "busy", "choose" (pick a device) or "offer" (also send elsewhere?)
  let state = { view: "ready" };
  // Devices this route was sent to since the last "Send" click, not to offer them again.
  let sentTo = new Set();

  const t = (key, params) => translate(settings.language, key, params);

  function setState(next) {
    state = next;
    render();
  }

  function button(label, className, onClick) {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = label;
    node.className = className;
    node.addEventListener("click", onClick);
    return node;
  }

  function buttonsFor({ view, devices }) {
    const { defaultDevice } = settings;
    if (view === "choose" || view === "offer") {
      const key = view === "offer" ? "alsoSendTo" : "sendTo";
      return [
        ...devices.map((device) =>
          button(t(key, { device: device.name }), "", () => send(device.id))),
        button(t(view === "offer" ? "noThanks" : "cancel"), "quiet", () =>
          setState({ view: "ready", message: view === "offer" ? state.message : null })),
      ];
    }

    const main = button(
      defaultDevice ? t("sendTo", { device: defaultDevice.name }) : t("send"),
      "primary",
      () => {
        sentTo = new Set();
        send(defaultDevice?.id);
      },
    );
    main.disabled = view === "busy";
    if (view === "busy") return [main];

    const result = [main];
    const others = settings.devices.filter((device) => device.id !== defaultDevice?.id);
    if (defaultDevice && others.length) {
      result.push(button(t("otherDevice"), "quiet", () =>
        setState({ view: "choose", devices: others, message: () => t("chooseDevice") })));
    }
    result.push(button(t("saveToWaze"), "", saveToWaze));
    return result;
  }

  // Messages are functions so that they follow a language change.
  function render() {
    status.textContent = state.message?.() ?? "";
    status.className = state.isError ? "error" : "";
    buttons.replaceChildren(...buttonsFor(state));
  }

  async function fetchKomoot(path, { query }) {
    const response = await pageFetch(`${CONFIG.komoot}/api/v007/${path}${query}`, {
      credentials: "include",
    });
    const { status: code } = response;
    if ([401, 403, 404].includes(code)) throw { code: "komoot-access" };
    if (!response.ok) throw { code: "komoot", status: code };
    return JSON.parse(await response.text());
  }

  const apiPath = (ref) => `${ref.kind === "smarttour" ? "smart_tours" : "tours"}/${ref.id}`;

  async function readPoints(ref) {
    return (await fetchKomoot(`${apiPath(ref)}/coordinates`, ref)).items;
  }

  async function readRoute(ref) {
    const [info, points] = await Promise.all([fetchKomoot(apiPath(ref), ref), readPoints(ref)]);
    const name = info.name || `Komoot ${ref.id}`;
    return {
      tour: { key: ref.key, name, sport: info.sport },
      gpx: buildGpx({ name, url: ref.url, points }),
    };
  }

  function stateAfter(result) {
    if (result.code === "choose-device") {
      return { view: "choose", devices: result.devices, message: () => t("chooseDevice") };
    }
    if (!result.ok) {
      return { view: "ready", isError: true, message: () => describeError(settings.language, result) };
    }
    sentTo.add(result.device.id);
    const message = () => t("sent", { device: result.device.name });
    const remaining = result.devices.filter((device) => !sentTo.has(device.id));
    // With a default device, the user chose not to be asked.
    if (settings.defaultDevice || !remaining.length) return { view: "ready", message };
    return { view: "offer", devices: remaining, message };
  }

  // The user may open another route meanwhile: then the result is no longer shown.
  const updaterFor = (ref) => (next) => {
    if (route?.key === ref.key) setState(next());
  };

  const stateAfterError = ({ code, status: httpStatus, detail, message }) =>
    stateAfter({ code, status: httpStatus, detail: detail || message });

  function describeSavedTrip({ distance }) {
    if (distance === undefined) return t("savedToWaze");
    const inKilometers = distance >= 1000;
    const rounded = inKilometers ? distance / 1000 : Math.round(distance / 10) * 10;
    const number = rounded.toLocaleString(settings.language, { maximumFractionDigits: 1 });
    return t("savedToWazeRoad", { distance: `${number} ${inKilometers ? "km" : "m"}` });
  }

  async function saveToWaze() {
    const ref = route;
    const update = updaterFor(ref);
    update(() => ({ view: "busy", message: () => t("reading") }));
    try {
      const [{ lat, lng }] = readTrack(await readPoints(ref));
      update(() => ({ view: "busy", message: () => t("savingToWaze") }));
      const result = await browser.runtime.sendMessage({ type: "waze", lat, lng });
      update(() => (result.ok
        ? { view: "ready", message: () => describeSavedTrip(result) }
        : stateAfterError(result)));
    } catch (error) {
      update(() => stateAfterError(error));
    }
  }

  async function send(deviceId) {
    const ref = route;
    const update = updaterFor(ref);
    update(() => ({ view: "busy", message: () => t("reading") }));
    try {
      const { tour, gpx } = await readRoute(ref);
      update(() => ({ view: "busy", message: () => t("sending") }));
      const result = await browser.runtime.sendMessage({ type: "send", tour, gpx, deviceId });
      update(() => stateAfter(result));
    } catch (error) {
      update(() => stateAfterError(error));
    }
  }

  async function checkPage() {
    const ref = parseTourUrl(location.href);
    if (ref?.key === route?.key) {
      // Komoot may rebuild its page and drop the panel.
      if (ref && !host.isConnected) document.documentElement.append(host);
      return;
    }
    route = ref;
    sentTo = new Set();
    setState({ view: "ready" });
    if (!ref) {
      host.remove();
      return;
    }
    document.documentElement.append(host);

    const record = await browser.runtime.sendMessage({ type: "status", key: ref.key });
    const untouched = route?.key === ref.key && state.view === "ready" && !state.message;
    if (!record?.sentAt || !untouched) return;
    setState({
      view: "ready",
      message: () =>
        t("alreadySent", { date: new Date(record.sentAt).toLocaleDateString(settings.language) }),
    });
  }

  async function loadSettings() {
    const stored = await browser.storage.local.get(["language", "defaultDevice", "devices"]);
    settings = {
      language: resolveLanguage(stored.language, browser.i18n.getUILanguage()),
      defaultDevice: stored.defaultDevice || null,
      devices: stored.devices || [],
    };
    render();
  }

  browser.storage.onChanged.addListener((changes) => {
    if (changes.language || changes.defaultDevice || changes.devices) loadSettings();
  });
  loadSettings().then(() => {
    checkPage();
    // Komoot changes pages without reloading.
    setInterval(checkPage, 700);
  });
})();
