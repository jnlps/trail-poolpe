"use strict";

function escapeXml(text) {
  return String(text)
    // Characters that are not allowed in XML 1.0
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Keeps the usable points of a Komoot track: [{ lat, lng, alt }]
function readTrack(points) {
  const track = (points || []).filter(({ lat, lng }) => Number.isFinite(lat) && Number.isFinite(lng));
  if (track.length < 2) throw Object.assign(new Error("The route has no track"), { code: "no-track" });
  return track;
}

function buildGpx({ name, url, points }) {
  const track = readTrack(points).map(({ lat, lng, alt }) => {
    const elevation = Number.isFinite(alt) ? `<ele>${alt}</ele>` : "";
    return `<trkpt lat="${lat}" lon="${lng}">${elevation}</trkpt>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Trail Poolpe" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${escapeXml(name)}</name><link href="${escapeXml(url)}"/></metadata>
<trk><name>${escapeXml(name)}</name><trkseg>
${track.join("\n")}
</trkseg></trk>
</gpx>
`;
}

// Matches /tour/123, /fr-fr/tour/123, /smarttour/123 and /smarttour/e123.
function parseTourUrl(href) {
  const url = new URL(href);
  const match = url.pathname.match(/\/(tour|smarttour)\/(e?\d+)(?:\/|$)/);
  if (!match) return null;
  const [, kind, id] = match;
  const shareToken = url.searchParams.get("share_token");
  // Present on private routes shared by link.
  const query = shareToken ? `?share_token=${encodeURIComponent(shareToken)}` : "";
  return { key: `${kind}:${id}`, kind, id, query, url: `${url.origin}/${kind}/${id}${query}` };
}

if (typeof module !== "undefined") module.exports = { buildGpx, readTrack, parseTourUrl };
