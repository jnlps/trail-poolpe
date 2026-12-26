"use strict";

// Reads "45.764, 4.8357". Returns null if these are not valid coordinates.
function parseCoordinates(text) {
  const match = text.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!match) return null;
  const [lat, lng] = [Number(match[1]), Number(match[2])];
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

if (typeof module !== "undefined") module.exports = { parseCoordinates };
