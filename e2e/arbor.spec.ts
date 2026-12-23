import { expect, test } from "@playwright/test";
import {
  advanceMock,
  mockDeletedPlayers,
  registerAtMock,
  resetMock,
  setMockArbor,
  setMockState,
  signIn,
  snapshot,
} from "./helpers";

// RFC 0045: Arbor as a second server type, behind the DSH_ARBOR flag.
const USER = "arbor-user";
const PASSWORD = "Arb0r-test!ok";
const SERVER = "arbor-one";
const UUID = "069a79f4-44e9-4726-a5be-fca90e38aaf5";

test.beforeEach(async () => {
  await resetMock();
  await registerAtMock(USER, PASSWORD);
});

test("flag off: the create form and the server page are unchanged", async ({ page }, testInfo) => {
  await signIn(page, USER, PASSWORD);
  await page.goto("/servers/new");
  await expect(page.getByTestId("name-input")).toBeVisible();
  await expect(page.getByTestId("type-choice")).toHaveCount(0);
  await expect(page.getByTestId("arbor-mod-picker")).toHaveCount(0);
  await expect(page.getByTestId("default-plugins-note")).toBeVisible();
  await snapshot(page, testInfo, "arbor-off-new");

  await page.getByTestId("name-input").fill("plain-one");
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("created")).toBeVisible();
  await page.getByTestId("view-created").click();
  await expect(page.getByRole("heading", { name: "plain-one" })).toBeVisible();
  await expect(page.getByTestId("arbor-section")).toHaveCount(0);
  await expect(page.getByTestId("server-type")).toHaveCount(0);
});

test("flag on: choose Arbor, pick a mod, then see status, switches and player-data deletion", async ({ page }, testInfo) => {
  await setMockArbor(true);
  await signIn(page, USER, PASSWORD);
  await page.goto("/servers/new");

  // ---- the choice: Spigot by default, with the plugin note; Arbor swaps it for the mod picker ----
  const choice = page.getByTestId("type-choice");
  await expect(choice).toContainText("Spigot (plugins)");
  await expect(choice).toContainText("Arbor (mods, Minecraft 26.3)");
  await expect(choice).toContainText("Players need a 26.3 client");
  await expect(page.getByTestId("type-spigot")).toBeChecked();
  await expect(page.getByTestId("arbor-mod-picker")).toHaveCount(0);
  await expect(choice).toContainText("It comes with");
  await snapshot(page, testInfo, "arbor-new-spigot");

  await page.getByTestId("type-arbor").check();
  const picker = page.getByTestId("arbor-mod-picker");
  await expect(picker).toBeVisible();
  await expect(page.getByTestId("link-included")).toContainText("always installed");
  await expect(picker).toContainText("Warps");
  await expect(page.getByTestId("mod-homes")).not.toBeChecked();
  await expect(page.getByTestId("default-plugins-note")).toHaveCount(0);
  await page.getByTestId("mod-homes").check();
  await page.getByTestId("name-input").fill(SERVER);
  await snapshot(page, testInfo, "arbor-new-arbor");
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("created")).toBeVisible();

  // ---- the server page ----
  await page.getByTestId("view-created").click();
  await expect(page.getByRole("heading", { name: SERVER })).toBeVisible();
  await expect(page.getByTestId("server-type")).toHaveText("Arbor (mods), Minecraft 26.3");
  await expect(page.getByTestId("arbor-mods")).toContainText("dsh-link 0.1.0");
  await expect(page.getByTestId("arbor-mods")).toContainText("Homes 0.1.0");
  await expect(page.getByTestId("plugins-section")).toHaveCount(0);
  await expect(page.getByText("Installed by default")).toHaveCount(0);

  // dsh-link starts off: no status, privacy text visible, shared data locked
  await expect(page.getByTestId("arbor-status-off")).toBeVisible();
  await expect(page.getByTestId("link-privacy")).toContainText("never sends IP addresses");
  await expect(page.getByTestId("link-privacy")).toContainText("/dsh privacy off");
  await expect(page.getByTestId("webhook-state")).toContainText("not set");
  await expect(page.getByTestId("webhook-input")).toBeDisabled();
  await expect(page.getByTestId("shared-privacy")).toContainText("Turn on dsh-link first");
  await expect(page.getByTestId("shared-toggle")).toBeDisabled();

  await page.getByTestId("link-toggle").click();
  await expect(page.getByTestId("link-toggle")).toBeChecked();
  await expect(page.getByTestId("shared-toggle")).toBeEnabled();
  await page.getByTestId("shared-toggle").click();
  await expect(page.getByTestId("shared-toggle")).toBeChecked();

  // Discord events webhook: write-only, only "set" / "not set" comes back
  await page.getByTestId("webhook-input").fill("https://example.com/not-discord");
  await expect(page.getByTestId("webhook-save")).toBeDisabled();
  await page.getByTestId("webhook-input").fill("https://discord.com/api/webhooks/123456789/abc-DEF_ghi");
  await page.getByTestId("webhook-save").click();
  await expect(page.getByTestId("webhook-state")).toContainText("set");
  await expect(page.getByTestId("webhook-state")).not.toContainText("not set");
  await expect(page.getByTestId("webhook-input")).toHaveValue("");
  await expect(page.locator("body")).not.toContainText("abc-DEF_ghi");
  await page.getByTestId("webhook-remove").click();
  await expect(page.getByTestId("webhook-state")).toContainText("not set");

  // live status: nothing while asleep, then the numbers once awake
  await setMockState(SERVER, "asleep", null);
  await page.reload();
  await expect(page.getByTestId("arbor-status-none")).toContainText("asleep");
  await setMockState(SERVER, "awake", 2);
  await page.reload();
  await expect(page.getByTestId("arbor-players")).toHaveText("2 of 20");
  await expect(page.getByTestId("arbor-tps")).toHaveText("19.8");
  await expect(page.getByTestId("arbor-last-save")).toContainText("minute");
  await expect(page.getByTestId("arbor-empty-since")).toHaveText("not empty");
  await snapshot(page, testInfo, "arbor-server");

  // turning dsh-link off also turns shared data off
  await page.getByTestId("link-toggle").click();
  await expect(page.getByTestId("shared-toggle")).not.toBeChecked();
  await expect(page.getByTestId("shared-toggle")).toBeDisabled();
  await expect(page.getByTestId("arbor-status-off")).toBeVisible();

  // ---- delete a player's shared data, by UUID, after a confirmation ----
  await page.getByTestId("player-uuid-input").fill("not-a-uuid");
  await expect(page.getByTestId("player-data-delete")).toBeDisabled();
  await page.getByTestId("player-uuid-input").fill(UUID);
  await expect(page.getByTestId("player-data-delete")).toBeEnabled();
  await page.getByTestId("player-data-delete").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(UUID);
  await snapshot(page, testInfo, "arbor-delete-player-data");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await mockDeletedPlayers()).toEqual([]);

  await page.getByTestId("player-data-delete").click();
  await page.getByTestId("player-data-confirm").click();
  await expect(page.getByTestId("player-data-deleted")).toContainText(UUID);
  expect(await mockDeletedPlayers()).toEqual([UUID]);
});

test("a mod that left the catalogue is what the create form complains about, not the name", async ({ page }, testInfo) => {
  await setMockArbor(true);
  await signIn(page, USER, PASSWORD);
  await page.goto("/servers/new");
  await page.getByTestId("type-arbor").check();
  await page.getByTestId("mod-homes").check();
  await page.getByTestId("name-input").fill(SERVER);

  // The form was loaded before the mod was withdrawn, so it sends an id the catalogue no longer has.
  await page.route("**/api/servers", (route) =>
    route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), arbor_mods: ["withdrawn-mod"] }) }),
  );
  await page.getByTestId("create-submit").click();
  const error = page.getByTestId("create-error");
  await expect(error).toHaveText("One of the chosen mods is not in the catalogue any more.");
  await snapshot(page, testInfo, "arbor-mod-withdrawn");
  await page.unroute("**/api/servers");

  // With no catalogue to pin the mod from, nothing is created either.
  await setMockArbor(false);
  await page.getByTestId("create-submit").click();
  await expect(error).toHaveText("The mod catalogue is not available right now. Try again in a moment.");
  expect(await (await page.request.get("/api/servers")).json()).toEqual([]);
});

test("flag on: a Spigot server keeps its plugins and has no Arbor section", async ({ page }) => {
  await setMockArbor(true);
  await signIn(page, USER, PASSWORD);
  await page.goto("/servers/new");
  await page.getByTestId("name-input").fill("spig-one");
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("created")).toBeVisible();
  await advanceMock("spig-one");
  await page.getByTestId("view-created").click();
  await expect(page.getByRole("heading", { name: "spig-one" })).toBeVisible();
  await expect(page.getByTestId("plugins-section")).toBeVisible();
  await expect(page.getByTestId("arbor-section")).toHaveCount(0);
});
