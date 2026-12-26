"use strict";

const deviceSelect = document.getElementById("device");
const languageSelect = document.getElementById("language");
const findButton = document.getElementById("find");
const statusText = document.getElementById("status");
const departureInput = document.getElementById("departure");
const departureStatus = document.getElementById("departure-status");

let language = "en";
let devices = [];
// A function, so that it follows a language change.
let message = null;

const t = (key, params) => translate(language, key, params);

function showMessage(next, isError = false) {
  message = next;
  statusText.textContent = message?.() ?? "";
  statusText.className = isError ? "error" : "";
}

async function render() {
  const stored = await browser.storage.local.get(["language", "defaultDevice", "devices"]);
  language = resolveLanguage(stored.language, browser.i18n.getUILanguage());
  devices = stored.devices || [];
  const { defaultDevice } = stored;
  // Keep showing the current choice even if the device left the account.
  if (defaultDevice && !devices.some((device) => device.id === defaultDevice.id)) {
    devices = [...devices, defaultDevice];
  }

  document.documentElement.lang = language;
  for (const node of document.querySelectorAll("[data-i18n]")) {
    node.textContent = t(node.dataset.i18n);
  }
  languageSelect.value = stored.language || "auto";
  deviceSelect.replaceChildren(
    new Option(t("askEveryTime"), ""),
    ...devices.map((device) => new Option(device.name, device.id)),
  );
  deviceSelect.value = defaultDevice?.id || "";
  if (message) statusText.textContent = message();
  else if (!devices.length) showMessage(() => t("noDevicesYet"));
}

languageSelect.addEventListener("change", async () => {
  await browser.storage.local.set({ language: languageSelect.value });
  await render();
});

deviceSelect.addEventListener("change", async () => {
  const device = devices.find(({ id }) => id === deviceSelect.value);
  if (device) await browser.storage.local.set({ defaultDevice: device });
  else await browser.storage.local.remove("defaultDevice");
});

departureInput.addEventListener("change", async () => {
  const departure = parseCoordinates(departureInput.value);
  const isEmpty = !departureInput.value.trim();
  if (departure) await browser.storage.local.set({ departure });
  else if (isEmpty) await browser.storage.local.remove("departure");
  const isValid = departure || isEmpty;
  departureStatus.textContent = t(isValid ? "wazeSaved" : "wazeInvalid");
  departureStatus.className = isValid ? "" : "error";
});

findButton.addEventListener("click", async () => {
  findButton.disabled = true;
  showMessage(() => t("findingDevices"));
  const result = await browser.runtime.sendMessage({ type: "devices" });
  if (result.ok) showMessage(() => t("devicesFound", { count: result.devices.length }));
  else showMessage(() => describeError(language, result), true);
  findButton.disabled = false;
  await render();
});

browser.storage.local.get("departure").then(({ departure }) => {
  if (departure) departureInput.value = `${departure.lat}, ${departure.lng}`;
});
render();
