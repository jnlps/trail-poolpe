"use strict";

// Runs inside an open Garmin Connect page, using the browser session.
// It is serialized before being injected, so it cannot use anything defined outside.
//
// Garmin has no public API for this. The sequence of requests follows the
// open source project https://github.com/bpauli/gccli (MIT).
//
// job: { gpx, name, activityTypePk, courseId?, deviceId? }, or { listOnly: true }
var runInGarminPage = async function (job) {
  const csrfToken =
    document.querySelector('meta[name="csrf-token"]')?.content || window.Garmin?.csrfToken;
  const result = { courseId: job.courseId || null };

  const fail = (code, details) => Object.assign(new Error(code), { code, ...details });

  async function call(step, method, path, body) {
    const headers = { accept: "application/json" };
    if (csrfToken) headers["connect-csrf-token"] = csrfToken;
    const isJson = body && !(body instanceof FormData);
    if (isJson) headers["content-type"] = "application/json";

    const response = await fetch(`/gc-api${path}`, {
      method,
      headers,
      body: isJson ? JSON.stringify(body) : body,
      credentials: "include",
    });
    if (!response.ok) throw fail("garmin", { step, status: response.status });
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw fail("garmin-response", { step });
    }
  }

  async function listDevices() {
    const devices = await call("devices", "GET", "/device-service/deviceregistration/devices");
    return (devices || [])
      .filter((device) => device.deviceId)
      .map((device) => ({
        id: String(device.deviceId),
        name: device.productDisplayName || device.displayName || String(device.deviceId),
      }));
  }

  // The course may have been deleted in Garmin Connect since it was last sent.
  async function courseExists(courseId) {
    try {
      await call("check", "GET", `/course-service/course/${courseId}`);
      return true;
    } catch (error) {
      if (error.status === 403 || error.status === 404) return false;
      throw error;
    }
  }

  async function createCourse() {
    const form = new FormData();
    form.append("file", new File([job.gpx], "route.gpx", { type: "application/gpx+xml" }));
    const course = await call("import", "POST", "/course-service/course/import", form);
    const points = course?.geoPoints;
    if (!points?.length) throw fail("garmin-response", { step: "import" });

    if (points.some((point) => point.elevation == null)) {
      const elevations = await call(
        "elevation",
        "POST",
        "/course-service/course/elevation?smoothingEnabled=true",
        points.map((point) => [point.latitude, point.longitude, null]),
      );
      (elevations || []).forEach((entry, index) => {
        if (points[index] && entry?.[2] != null) points[index].elevation = entry[2];
      });
    }

    const copiedFields = [
      "boundingBox", "coordinateSystem", "courseLines", "coursePoints", "distanceMeter",
      "elapsedSeconds", "elevationGainMeter", "elevationLossMeter", "favorite", "geoPoints",
      "hasPaceBand", "hasPowerGuide", "hasTurnDetectionDisabled", "includeLaps",
      "matchedToSegments", "openStreetMap", "rulePK", "sourceTypeId", "speedMeterPerSecond",
      "startPoint", "userProfilePk",
    ];
    const payload = { coordinateSystem: "WGS84", sourceTypeId: 3, startPoint: points[0], rulePK: 2 };
    for (const field of copiedFields) {
      if (course[field] != null) payload[field] = course[field];
    }
    payload.courseName = job.name;
    payload.activityTypePk = job.activityTypePk;
    payload.coursePrivacy = 2; // private

    const saved = await call("save", "POST", "/course-service/course", payload);
    if (!saved?.courseId) throw fail("garmin-response", { step: "save" });
    return saved.courseId;
  }

  try {
    result.devices = await listDevices();
    if (!result.devices.length) throw fail("no-device");
    if (job.listOnly) return { ...result, ok: true };

    const device = job.deviceId
      ? result.devices.find(({ id }) => id === job.deviceId)
      : result.devices.length === 1 && result.devices[0];
    if (!device) return { ...result, code: "choose-device" };

    if (result.courseId && !(await courseExists(result.courseId))) result.courseId = null;
    if (!result.courseId) result.courseId = await createCourse();

    await call("send", "POST", "/device-service/devicemessage/messages", [
      {
        deviceId: Number(device.id),
        messageUrl: `course-service/course/fit/${result.courseId}/${device.id}?elevation=true`,
        messageType: "courses",
        messageName: job.name,
        groupName: null,
        priority: 0,
        fileType: "FIT",
        metaDataId: result.courseId,
      },
    ]);
    return { ...result, ok: true, device };
  } catch (error) {
    const { status, step } = error;
    const code = status === 401 || status === 403 ? "login" : error.code || "unknown";
    return { ...result, code, step, status, detail: error.message };
  }
};
