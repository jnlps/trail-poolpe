// Minimal stand-ins for komoot.com, connect.garmin.com, waze.com and OSRM.
const http = require("node:http");

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, "127.0.0.1", () => resolve(server));
});

function json(response, body, status = 200) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function html(response, body, cookie) {
  response.writeHead(200, {
    "content-type": "text/html",
    "set-cookie": `${cookie}=ok; HttpOnly; SameSite=Lax`,
  });
  response.end(`<!doctype html>${body}`);
}

async function startKomoot() {
  const state = { lastElevation: 310 };
  const server = await listen((request, response) => {
    const url = request.url.split("?")[0];
    if (!url.startsWith("/api/")) return html(response, "<title>komoot</title>", "session");
    if (!/session=ok/.test(request.headers.cookie || "")) return json(response, {}, 403);
    if (url === "/api/v007/tours/42") return json(response, { name: "Tour & <test>", sport: "hike" });
    if (url === "/api/v007/tours/42/coordinates") {
      return json(response, {
        items: [{ lat: 45.1, lng: 5.1, alt: 300 }, { lat: 45.2, lng: 5.2, alt: state.lastElevation }],
      });
    }
    return json(response, {}, 404);
  });
  return { server, state, origin: `http://localhost:${server.address().port}` };
}

// Reproduces the parts of the Waze web map used by the extension.
async function startWaze() {
  // unreachable: destination without a route. refuse: Waze rejects the requests.
  const state = { saved: [], loggedIn: true, failSave: false, unreachable: null, refuse: false };
  const server = await listen((request, response) => {
    if (request.method === "POST") {
      if (!state.failSave) state.saved.push(request.url);
      return json(response, {}, state.failSave ? 500 : 200);
    }
    if (request.url.startsWith("/live-map/api/user-drive")) {
      return json(response, {}, state.refuse ? 403 : 201);
    }
    const hasRoute = !state.refuse && !request.url.includes(`to=ll.${state.unreachable}&`);
    const account = state.loggedIn ? "header__user-box" : "header__login-button";
    return html(response, `<body><script>
      const add = (markup) => document.body.insertAdjacentHTML("beforeend", markup);
      setTimeout(() => add('<div data-e2e="${account}"></div>'), 200);
      setTimeout(async () => {
        await fetch("/live-map/api/user-drive");
        if (!${hasRoute}) return add('<div class="wz-error-popup">No way to drive</div>');
        add('<button data-hook="SAVE_TO_APP_BUTTON">Save</button>');
        document.querySelector("button").onclick = async () => {
          const { ok } = await fetch(location.href, { method: "POST" });
          add(ok
            ? '<div class="notifications-popup"><i class="w-icon-alert-success"></i></div>'
            : '<i class="wz-icon is-error"></i>');
        };
      }, 400);
    </script>`, "wsession");
  });
  return { server, state, origin: `http://localhost:${server.address().port}` };
}

async function startOsrm() {
  const state = { requests: [], road: null };
  const server = await listen((request, response) => {
    state.requests.push(request.url);
    response.setHeader("access-control-allow-origin", "*");
    if (!state.road) return json(response, { code: "NoRoute" }, 400);
    return json(response, { code: "Ok", waypoints: [{}, state.road] });
  });
  return { server, state, origin: `http://localhost:${server.address().port}` };
}

async function startGarmin() {
  const state = { calls: [], devices: [], loggedIn: true, failSend: false, nextCourseId: 900 };
  const server = await listen(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;

    if (!request.url.startsWith("/gc-api")) {
      if (!state.loggedIn && request.url !== "/signin") {
        response.writeHead(302, { location: "/signin" });
        return response.end();
      }
      const token = state.loggedIn ? '<meta name="csrf-token" content="token">' : "";
      return html(response, token, "gsession");
    }

    const route = `${request.method} ${request.url.replace("/gc-api", "")}`;
    state.calls.push({ route, body });
    const authorized =
      request.headers["connect-csrf-token"] === "token" &&
      /gsession=ok/.test(request.headers.cookie || "");
    if (!authorized) return json(response, {}, 403);

    if (route === "GET /device-service/deviceregistration/devices") return json(response, state.devices);
    if (route === "POST /course-service/course/import") {
      return json(response, {
        geoPoints: [
          { latitude: 45.1, longitude: 5.1, elevation: null },
          { latitude: 45.2, longitude: 5.2, elevation: null },
        ],
        distanceMeter: 12,
        unknownField: 1,
      });
    }
    if (route.startsWith("POST /course-service/course/elevation")) {
      return json(response, [[45.1, 5.1, 300], [45.2, 5.2, 310]]);
    }
    if (route === "POST /course-service/course") return json(response, { courseId: state.nextCourseId++ });
    if (route.startsWith("GET /course-service/course/")) return json(response, {});
    if (route === "POST /device-service/devicemessage/messages") {
      return state.failSend ? json(response, {}, 500) : json(response, [{}]);
    }
    return json(response, {}, 404);
  });
  return { server, state, origin: `http://127.0.0.1:${server.address().port}` };
}

module.exports = { startKomoot, startGarmin, startOsrm, startWaze };
