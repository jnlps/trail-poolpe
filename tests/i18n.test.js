const test = require("node:test");
const assert = require("node:assert");
const { MESSAGES, resolveLanguage, translate, describeError } = require("../extension/lib/i18n.js");

test("follows the browser language, with English as the fallback", () => {
  assert.equal(resolveLanguage(undefined, "fr-CA"), "fr");
  assert.equal(resolveLanguage("auto", "de"), "de");
  assert.equal(resolveLanguage("auto", "es-ES"), "en");
});

test("the language setting overrides the browser language", () => {
  assert.equal(resolveLanguage("de", "fr"), "de");
});

test("all languages have the same messages and placeholders", () => {
  const placeholders = (text) => (text.match(/\{\w+\}/g) || []).sort();
  for (const [language, messages] of Object.entries(MESSAGES)) {
    assert.deepEqual(Object.keys(messages), Object.keys(MESSAGES.en), language);
    for (const [key, text] of Object.entries(messages)) {
      assert.deepEqual(placeholders(text), placeholders(MESSAGES.en[key]), `${language}: ${key}`);
    }
  }
});

test("describes errors", () => {
  assert.equal(translate("de", "sendTo", { device: "Edge" }), "An Edge senden");
  assert.equal(
    describeError("en", { code: "garmin", step: "send", status: 500 }),
    "Garmin refused this step: sending to the device (error 500).",
  );
  assert.match(describeError("fr", { detail: "boom" }), /boom/);
});
