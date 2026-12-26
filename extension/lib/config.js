"use strict";

var CONFIG = {
  komoot: "https://www.komoot.com",
  garmin: "https://connect.garmin.com",
  waze: "https://www.waze.com",
  // Public OpenStreetMap routing service, only used when Waze finds no way to the start.
  osrm: "https://router.project-osrm.org",
  pageTimeoutMs: 30000,
  // Waze cannot save a trip without a departure, but its app then starts from the position
  // of the phone. So any place will do, and this one is an easter egg.
  defaultDeparture: { lat: 48.83464019656219, lng: 2.3707109644458733 },
};
