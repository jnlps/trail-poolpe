const test = require("node:test");
const assert = require("node:assert");
const { parseCoordinates } = require("../extension/lib/coordinates.js");

test("reads coordinates", () => {
  assert.deepEqual(parseCoordinates(" 45.764, 4.8357 "), { lat: 45.764, lng: 4.8357 });
  assert.deepEqual(parseCoordinates("-33 -70.5"), { lat: -33, lng: -70.5 });
});

test("rejects anything else", () => {
  for (const text of ["", "Lyon", "45.764", "45,764, 4,8357", "91, 0", "0, 181"]) {
    assert.equal(parseCoordinates(text), null, text);
  }
});
