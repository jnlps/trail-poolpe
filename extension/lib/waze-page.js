"use strict";

// Runs inside the Waze web map, opened on a trip, using the browser session.
// It is serialized before being injected, so it cannot use anything defined outside.
// The selectors do not depend on the language of the page.
var saveTripInWazePage = async function (timeoutMs) {
  const find = (selector) => document.querySelector(selector);
  const until = async (check) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = check();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return null;
  };
  const findButton = () => find('[data-hook="SAVE_TO_APP_BUTTON"]');

  // The header shows one of these once Waze knows whether the user is signed in.
  const account = await until(() =>
    find('[data-e2e="header__user-box"], [data-e2e="header__login-button"]'));
  if (account?.dataset.e2e === "header__login-button") return { code: "waze-login" };
  if (!account || !(await until(() => findButton() || find(".wz-error-popup")))) {
    return { code: "waze-timeout" };
  }
  if (!findButton()) {
    // Waze shows "There's no way to drive" both when there is no route and when it refuses
    // the request (error 403). Only the response tells them apart.
    const request = performance.getEntriesByType("resource")
      .findLast(({ name }) => name.includes("/live-map/api/user-drive"));
    return { code: request?.responseStatus === 403 ? "waze-refused" : "waze-no-route" };
  }

  findButton().click();
  const outcome = await until(() => {
    if (find(".notifications-popup .w-icon-alert-success")) return { ok: true };
    if (find(".wz-icon.is-pending-login")) return { code: "waze-login" };
    if (find(".wz-icon.is-error")) return { code: "waze-save" };
    return null;
  });
  return outcome || { code: "waze-timeout" };
};
