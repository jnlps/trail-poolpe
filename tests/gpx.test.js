const test = require("node:test");
const assert = require("node:assert");
const { buildGpx, parseTourUrl, readTrack } = require("../extension/lib/gpx.js");

test("recognizes route URLs", () => {
  assert.equal(parseTourUrl("https://www.komoot.com/fr-fr/tour/123?ref=x").key, "tour:123");
  assert.equal(parseTourUrl("https://www.komoot.com/smarttour/e45/name").key, "smarttour:e45");
  assert.equal(
    parseTourUrl("https://www.komoot.com/tour/1?share_token=ab&ref=x").url,
    "https://www.komoot.com/tour/1?share_token=ab",
  );
  for (const path of ["/discover", "/tour/123abc", "/user/1/routes"]) {
    assert.equal(parseTourUrl(`https://www.komoot.com${path}`), null);
  }
});

test("builds an escaped GPX file, including elevation 0", () => {
  const gpx = buildGpx({
    name: "Col <A> & B",
    url: "https://x/?a=1&b=2",
    points: [{ lat: 1, lng: 2, alt: 0 }, { lat: 3, lng: 4 }],
  });
  assert.match(gpx, /<name>Col &lt;A&gt; &amp; B<\/name>/);
  assert.match(gpx, /<trkpt lat="1" lon="2"><ele>0<\/ele><\/trkpt>/);
  assert.match(gpx, /<trkpt lat="3" lon="4"><\/trkpt>/);
});

test("rejects a route without a track", () => {
  assert.throws(() => buildGpx({ name: "x", url: "y", points: [] }), { code: "no-track" });
  assert.throws(() => readTrack(undefined), { code: "no-track" });
});
