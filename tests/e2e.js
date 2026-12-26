// End-to-end test: real headless Firefox, fake Komoot, Garmin, Waze and OSRM servers.
// It does NOT check that the real services still accept these requests.
//
// Set SCREENSHOTS=<folder> to also save pictures of the interface.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert");
const { startFirefox, until } = require("./firefox.js");
const { startKomoot, startGarmin, startOsrm, startWaze } = require("./fake-servers.js");

const EXTENSION_UUID = "11111111-2222-4333-8444-555555555555";
const WATCH = { deviceId: 3456789012, productDisplayName: "Forerunner 255" };
const STRAP = { deviceId: 2, productDisplayName: "HRM 600" };

// Copy of the extension that talks to the fake servers.
function prepareExtension(target, { komoot, garmin, waze, osrm }) {
  fs.cpSync(path.join(__dirname, "../extension"), target, { recursive: true });
  const replace = (file, pairs) => {
    const name = path.join(target, file);
    let text = fs.readFileSync(name, "utf8");
    for (const [from, to] of pairs) text = text.replaceAll(from, to);
    fs.writeFileSync(name, text);
  };
  // Match patterns ignore ports.
  replace("manifest.json", [
    ["https://www.komoot.com/", "http://localhost/"],
    ["https://connect.garmin.com/", "http://127.0.0.1/"],
    ["https://www.waze.com/", "http://localhost/"],
  ]);
  replace("lib/config.js", [
    ["https://www.komoot.com", komoot.origin],
    ["https://connect.garmin.com", garmin.origin],
    ["https://www.waze.com", waze.origin],
    ["https://router.project-osrm.org", osrm.origin],
  ]);
  return JSON.parse(fs.readFileSync(path.join(target, "manifest.json"))).browser_specific_settings.gecko.id;
}

async function scenario(firefox, { komoot, garmin, waze, osrm }) {
  const done = (name) => console.log(`ok - ${name}`);
  const PANEL = `document.querySelector("#trail-poolpe")?.shadowRoot`;
  const page = await firefox.open(`${komoot.origin}/discover`);

  const status = () => firefox.evaluate(page, `${PANEL}?.querySelector("p").textContent`);
  const labels = () => firefox.evaluate(page,
    `[...(${PANEL}?.querySelectorAll("button") ?? [])].map((button) => button.textContent)`);
  const click = (label) => firefox.evaluate(page,
    `[...${PANEL}.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
  const go = (url) => firefox.evaluate(page, `history.pushState({}, "", ${JSON.stringify(url)})`);
  const expectStatus = async (pattern) => {
    try {
      await until(`status ${pattern}`, async () => pattern.test((await status()) || ""));
    } catch (error) {
      throw new Error(`${error.message}, got: ${await status()}`);
    }
  };
  const expectLabels = async (expected) => {
    const matches = async () => JSON.stringify(await labels()) === JSON.stringify(expected);
    await until(`buttons ${expected}`, matches).catch(async (error) => {
      throw new Error(`${error.message}, got: ${await labels()}`);
    });
  };
  const count = (part) => garmin.state.calls.filter(({ route }) => route.includes(part)).length;
  const lastDevice = () => JSON.parse(garmin.state.calls.at(-1).body)[0].deviceId;
  const garminTabs = async () => (await firefox.tabs()).filter(({ url }) => url.startsWith(garmin.origin));
  const screenshot = async (context, name, selector) => {
    if (!process.env.SCREENSHOTS) return;
    const box = await firefox.evaluate(context,
      `(({ x, y, width, height }) => ({ x: x - 8, y: y - 8, width: width + 16, height: height + 16 }))(${selector}.getBoundingClientRect())`);
    box.x = Math.max(box.x, 0);
    box.y = Math.max(box.y, 0);
    const url = await firefox.evaluate(context, "location.href");
    await firefox.screenshot(url, path.join(process.env.SCREENSHOTS, `${name}.png`), box);
  };
  const PANEL_BOX = `${PANEL}.querySelector(".box")`;

  // The settings page. English is set explicitly: Firefox may run in another language.
  const popup = await firefox.openExtensionPage("popup.html");
  const choose = (id, value) => firefox.evaluate(popup,
    `(() => { const s = document.getElementById("${id}"); s.value = "${value}"; s.dispatchEvent(new Event("change")); })()`);
  const popupText = (selector) => firefox.evaluate(popup, `document.querySelector("${selector}").textContent`);
  await choose("language", "en");
  await until("English settings", async () => (await popupText("#find")) === "Find my devices");

  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.deepEqual(await labels(), []);
  await go("/fr-fr/tour/42");
  await expectLabels(["Send to my watch", "Save start to Waze app"]);
  done("the button appears on routes only, without a page reload");

  garmin.state.loggedIn = false;
  await click("Send to my watch");
  await expectStatus(/Sign in to Garmin/);
  assert.equal(garmin.state.calls.length, 0);
  for (const { context } of await garminTabs()) await firefox.close(context);
  garmin.state.loggedIn = true;
  done("asks to sign in to Garmin");

  garmin.state.devices = [WATCH, STRAP];
  garmin.state.failSend = true;
  await click("Send to my watch");
  await expectLabels(["Send to Forerunner 255", "Send to HRM 600", "Cancel"]);
  await click("Send to Forerunner 255");
  await expectStatus(/sending to the device \(error 500\)/);
  garmin.state.failSend = false;
  await click("Send to my watch");
  await expectStatus(/Which device/);
  await click("Send to Forerunner 255");
  await expectStatus(/Sent to Forerunner 255/);
  assert.equal(count("course/import"), 1);
  done("asks for the device, and does not duplicate the course after a failure");

  const created = JSON.parse(
    garmin.state.calls.find(({ route }) => route === "POST /course-service/course").body);
  assert.equal(created.courseName, "Tour & <test>");
  assert.equal(created.activityTypePk, 3);
  assert.equal(created.coursePrivacy, 2);
  assert.equal(created.geoPoints[1].elevation, 310);
  assert.equal(created.unknownField, undefined);
  const [message] = JSON.parse(garmin.state.calls.at(-1).body);
  assert.equal(message.deviceId, 3456789012);
  assert.equal(message.messageUrl, "course-service/course/fit/900/3456789012?elevation=true");
  assert.equal((await garminTabs()).length, 0);
  done("sends the expected data and closes the Garmin tab");

  await expectLabels(["Also send to HRM 600", "No thanks"]);
  await click("No thanks");
  await expectLabels(["Send to my watch", "Save start to Waze app"]);
  assert.match(await status(), /Sent to Forerunner 255/);
  done("the offer to send elsewhere replaces the main button and can be refused");

  await click("Send to my watch");
  await expectStatus(/Which device/);
  await click("Send to Forerunner 255");
  await expectStatus(/Sent to Forerunner 255/);
  await click("Also send to HRM 600");
  await expectStatus(/Sent to HRM 600/);
  await expectLabels(["Send to my watch", "Save start to Waze app"]);
  assert.equal(lastDevice(), STRAP.deviceId);
  assert.equal(count("course/import"), 1);
  done("a device that already got the route is not offered again");

  await firefox.evaluate(popup, `browser.storage.local.remove("devices")`);
  await firefox.evaluate(popup, `document.getElementById("find").click()`);
  await until("devices", async () => (await popupText("#status")) === "Devices found: 2.");
  await until("device list", async () => (await popupText("#device")) === "Ask every timeForerunner 255HRM 600");
  await choose("device", WATCH.deviceId);
  await expectLabels(["Send to Forerunner 255", "Choose another device", "Save start to Waze app"]);
  done("the settings list the devices and store a default one");

  komoot.state.lastElevation = 320;
  const before = count("devicemessage");
  await click("Send to Forerunner 255");
  await until("send", () => count("devicemessage") === before + 1);
  await expectStatus(/Sent to Forerunner 255/);
  await expectLabels(["Send to Forerunner 255", "Choose another device", "Save start to Waze app"]);
  assert.equal(lastDevice(), WATCH.deviceId);
  assert.equal(count("course/import"), 2);
  await screenshot(page, "button", PANEL_BOX);
  done("the default device is used without asking; an edited route gets a new course");

  await click("Choose another device");
  await expectLabels(["Send to HRM 600", "Cancel"]);
  await click("Cancel");
  await expectLabels(["Send to Forerunner 255", "Choose another device", "Save start to Waze app"]);
  await click("Choose another device");
  await click("Send to HRM 600");
  await expectStatus(/Sent to HRM 600/);
  assert.equal(lastDevice(), STRAP.deviceId);
  await expectLabels(["Send to Forerunner 255", "Choose another device", "Save start to Waze app"]);
  done("another device can be chosen once, without changing the default");

  const wazeTabs = async () => (await firefox.tabs()).filter(({ url }) => url.startsWith(waze.origin));
  const closeWaze = async () => {
    for (const { context } of await wazeTabs()) await firefox.close(context);
  };
  const tripFrom = (departure) => `/live-map/directions?to=ll.45.1%2C5.1&from=ll.${departure}`;
  await click("Save start to Waze app");
  await expectStatus(/^Saved\. Open Waze/);
  assert.deepEqual(waze.state.saved, [tripFrom("48.83464019656219%2C2.3707109644458733")]);
  assert.equal((await wazeTabs()).length, 0);
  done("saves the start of the route to Waze from a background tab");

  waze.state.loggedIn = false;
  await click("Save start to Waze app");
  await expectStatus(/Sign in to Waze/);
  assert.equal((await wazeTabs()).length, 1);
  await closeWaze();
  waze.state.loggedIn = true;
  waze.state.failSave = true;
  await click("Save start to Waze app");
  await expectStatus(/Waze could not save/);
  await closeWaze();
  waze.state.failSave = false;
  assert.equal(waze.state.saved.length, 1);
  done("reports a missing Waze sign-in or a failed save, and leaves the tab open");

  waze.state.refuse = true;
  await click("Save start to Waze app");
  await expectStatus(/Waze refused/);
  await closeWaze();
  waze.state.refuse = false;
  assert.equal(osrm.state.requests.length, 0);
  waze.state.unreachable = "45.1%2C5.1";
  await click("Save start to Waze app");
  await expectStatus(/no way to drive/);
  assert.equal((await wazeTabs()).length, 1);
  await closeWaze();
  osrm.state.road = { location: [5.12, 45.11], distance: 1312.4 };
  await click("Save start to Waze app");
  await expectStatus(/closest road, 1\.3 km from the start/);
  assert.equal(osrm.state.requests.at(-1),
    "/route/v1/driving/2.3707109644458733,48.83464019656219;5.1,45.1?overview=false");
  assert.match(waze.state.saved.pop(), /to=ll\.45\.11%2C5\.12&/);
  assert.equal((await wazeTabs()).length, 0);
  waze.state.unreachable = null;
  done("goes to the closest reachable road, and tells a refusal from a missing route");

  await choose("departure", "45,764, 4,8357");
  await until("invalid departure", async () => /Enter a latitude/.test(await popupText("#departure-status")));
  await choose("departure", "45.764, 4.8357");
  await until("valid departure", async () => (await popupText("#departure-status")) === "Saved.");
  await click("Save start to Waze app");
  await until("custom departure", () => waze.state.saved[1] === tripFrom("45.764%2C4.8357"));
  await expectStatus(/^Saved\. Open Waze/);
  await choose("departure", "");
  assert.deepEqual(await firefox.evaluate(popup, `browser.storage.local.get("departure")`), {});
  await screenshot(popup, "settings", "document.body");
  done("uses the departure from the settings");

  await choose("language", "de");
  await expectLabels(["An Forerunner 255 senden", "Anderes Gerät wählen", "Start in Waze-App speichern"]);
  await expectStatus(/^Gespeichert/);
  await choose("language", "fr");
  await expectLabels(["Envoyer à Forerunner 255", "Choisir un autre appareil", "Enregistrer le départ dans Waze"]);
  await until("French settings", async () => (await popupText("#find")) === "Rechercher mes appareils");
  done("the language can be changed in the settings and applies at once");

  await go("/tour/99");
  await until("new route", async () => (await status()) === "");
  await click("Envoyer à Forerunner 255");
  await expectStatus(/Komoot refuse/);
  await click("Enregistrer le départ dans Waze");
  await until("Waze error", async () => /Komoot refuse/.test(await status()) && (await labels()).length === 3);
  assert.equal(waze.state.saved.length, 2);
  await go("/tour/42");
  await expectStatus(/Déjà envoyé le \d+\/\d+\/\d+/);
  done("reports an inaccessible route, and shows when a route was already sent");

  // Firefox runs the content script again in open pages when the extension is updated.
  const panels = () => firefox.evaluate(page, `document.querySelectorAll("#trail-poolpe").length`);
  await firefox.evaluate(popup, `void setTimeout(() => browser.runtime.reload(), 200)`);
  await until("new panel", () => firefox.evaluate(page,
    `[...document.querySelectorAll("#trail-poolpe")].some((panel) => /Déjà/.test(panel.shadowRoot.textContent))`));
  // Longer than the interval at which the panel is put back in the page.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(await panels(), 1, "number of panels after an update");
  await go("/discover");
  await until("no panel", async () => (await panels()) === 0);
  done("updating the extension replaces the panel of the previous version");
}

(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "trail-poolpe-"));
  const komoot = await startKomoot();
  const garmin = await startGarmin();
  const waze = await startWaze();
  const osrm = await startOsrm();
  const servers = { komoot, garmin, waze, osrm };
  let firefox;
  try {
    const extension = path.join(work, "extension");
    const extensionId = prepareExtension(extension, servers);
    firefox = await startFirefox({
      profile: path.join(work, "profile"), extension, extensionId, extensionUuid: EXTENSION_UUID,
    });
    await scenario(firefox, servers);
    console.log("All good.");
  } catch (error) {
    console.error(`FAILED: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await firefox?.stop();
    for (const { server } of Object.values(servers)) {
      server.closeAllConnections();
      server.close();
    }
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})();
