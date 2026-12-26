"use strict";

// Komoot sports -> Garmin activity types. The "e_" variants are e-bikes.
const ACTIVITY_TYPES = {
  hike: 3, mountaineering: 3, mountaineering_easy: 3, snowshoe: 3, nordicwalking: 9,
  jogging: 1, touringbicycle: 2, citybike: 2, racebike: 10, mtb: 5, mtb_easy: 143,
  mtb_advanced: 5, downhillbike: 5, e_touringbicycle: 176, e_racebike: 176,
  e_mtb: 175, e_mtb_easy: 175, e_mtb_advanced: 175,
};
const OTHER_ACTIVITY = 4;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Calls check(tab) on the loaded tab until it returns something, or gives up.
async function pollTab(tabId, check) {
  const deadline = Date.now() + CONFIG.pageTimeoutMs;
  while (Date.now() < deadline) {
    const tab = await browser.tabs.get(tabId);
    // The URL is hidden on pages without permission, including the initial about:blank.
    if (tab.status === "complete" && tab.url) {
      const outcome = await check(tab);
      if (outcome) return outcome;
    }
    await wait(400);
  }
  return "timeout";
}

function waitForGarmin(tabId) {
  return pollTab(tabId, async (tab) => {
    const url = new URL(tab.url);
    if (url.origin !== CONFIG.garmin || /sign-?in/i.test(url.pathname)) return "login";
    const [injection] = await browser.scripting
      .executeScript({
        target: { tabId },
        func: () => Boolean(document.querySelector('meta[name="csrf-token"]')),
      })
      .catch(() => []);
    return injection?.result && "ready";
  });
}

// Runs a job in a Garmin Connect tab. Reuses an open tab, or opens one in the
// background and closes it afterwards. The tab is shown when the user must act.
async function runGarminJob(job) {
  const [existing] = await browser.tabs.query({
    url: `${CONFIG.garmin}/*`,
    discarded: false,
    status: "complete",
  });
  const tab =
    existing ||
    (await browser.tabs.create({ url: `${CONFIG.garmin}/app/courses`, active: false }));

  const readiness = await waitForGarmin(tab.id);
  let result = { code: readiness };
  if (readiness === "ready") {
    const [injection] = await browser.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: runInGarminPage,
      args: [job],
    });
    result = injection?.result || { code: "timeout" };
  }

  if (result.devices?.length) await browser.storage.local.set({ devices: result.devices });
  if (result.code === "login" || result.code === "timeout") {
    await browser.tabs.update(tab.id, { active: true });
  } else if (!existing) {
    await browser.tabs.remove(tab.id).catch(() => {});
  }
  return result;
}

async function hashText(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Remembers which Garmin course belongs to which Komoot route, to avoid duplicates.
async function readSentRecord(key) {
  const name = `sent:${key}`;
  return (await browser.storage.local.get(name))[name] || null;
}

async function sendRoute({ tour, gpx, deviceId }) {
  const previous = await readSentRecord(tour.key);
  const hash = await hashText(gpx);
  // A route edited on Komoot since it was last sent needs a new course.
  const known = previous?.hash === hash ? previous : null;

  const result = await runGarminJob({
    gpx,
    name: tour.name,
    courseId: known?.courseId,
    activityTypePk: ACTIVITY_TYPES[tour.sport] || OTHER_ACTIVITY,
    deviceId,
  });

  // Saved even if a later step failed, so that trying again reuses the course.
  if (result.courseId) {
    const sentAt = result.ok ? new Date().toISOString() : known?.sentAt;
    await browser.storage.local.set({
      [`sent:${tour.key}`]: { courseId: result.courseId, hash, sentAt },
    });
  }
  return result;
}

// Saves a trip in the Waze account from a background tab, left open unless it succeeds.
async function saveTrip(departure, destination) {
  const place = ({ lat, lng }) => `ll.${lat}%2C${lng}`;
  const tab = await browser.tabs.create({
    url: `${CONFIG.waze}/live-map/directions?to=${place(destination)}&from=${place(departure)}`,
    active: false,
  });
  const readiness = await pollTab(tab.id, ({ url }) => url.startsWith(`${CONFIG.waze}/`) && "ready");
  let result = null;
  if (readiness === "ready") {
    const [injection] = await browser.scripting
      .executeScript({
        target: { tabId: tab.id },
        func: saveTripInWazePage,
        args: [CONFIG.pageTimeoutMs],
      })
      .catch(() => []);
    result = injection?.result;
  }
  if (result?.ok) await browser.tabs.remove(tab.id).catch(() => {});
  return { tab, result: result || { code: "waze-timeout" } };
}

// Closest place to the destination that can be reached by car from the departure:
// { lat, lng, distance (m) }, or null.
async function findReachableRoad(departure, destination) {
  const points = [departure, destination].map(({ lat, lng }) => `${lng},${lat}`).join(";");
  try {
    const response = await fetch(`${CONFIG.osrm}/route/v1/driving/${points}?overview=false`, {
      signal: AbortSignal.timeout(15000),
    });
    const { location: [lng, lat], distance } = (await response.json()).waypoints[1];
    return { lat, lng, distance };
  } catch {
    return null;
  }
}

// Saves a trip to the start of the route, so that it shows up in the Waze app.
async function saveToWaze(start) {
  const { departure = CONFIG.defaultDeparture } = await browser.storage.local.get("departure");
  let { tab, result } = await saveTrip(departure, start);

  if (result.code === "waze-no-route") {
    const road = await findReachableRoad(departure, start);
    if (road) {
      await browser.tabs.remove(tab.id).catch(() => {});
      ({ tab, result } = await saveTrip(departure, road));
      if (result.ok) return { ok: true, distance: road.distance };
    }
  }

  if (!result.ok) await browser.tabs.update(tab.id, { active: true });
  return result;
}

// One job at a time: two quick clicks must not create two courses or trips.
let queue = Promise.resolve();
function enqueue(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

const HANDLERS = {
  send: (message) => enqueue(() => sendRoute(message)),
  devices: () => enqueue(() => runGarminJob({ listOnly: true })),
  waze: (message) => enqueue(() => saveToWaze(message)),
  status: (message) => readSentRecord(message.key),
};

browser.runtime.onMessage.addListener(async (message) => {
  try {
    return await HANDLERS[message.type](message);
  } catch (error) {
    return { code: "unknown", detail: error.message };
  }
});
