import { expect, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { MOCK_URL } from "../playwright.config";

const SCREENSHOT_DIR = path.join(__dirname, "..", "test-results", "screenshots");

/** Full-page screenshot per project, plus a check that nothing overflows sideways. */
export async function snapshot(page: Page, testInfo: TestInfo, name: string) {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const file = path.join(SCREENSHOT_DIR, `${testInfo.project.name}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await testInfo.attach(`${testInfo.project.name}-${name}`, { path: file, contentType: "image/png" });
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth, `${name} must not scroll horizontally`).toBeLessThanOrEqual(overflow.innerWidth);
}

export async function resetMock() {
  const response = await fetch(`${MOCK_URL}/mock/reset`, { method: "POST" });
  expect(response.ok).toBeTruthy();
}

/** Creates the account straight at the mock UserAuth, skipping the form. */
export async function registerAtMock(username: string, password: string) {
  const response = await fetch(`${MOCK_URL}/userauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  expect(response.status).toBe(201);
}

/** A bearer token from the mock UserAuth, for talking to the mock API directly. */
export async function tokenFromMock(username: string, password: string): Promise<string> {
  const response = await fetch(`${MOCK_URL}/userauth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { token: string }).token;
}

/** Signs in on the portal's own form and lands on /servers. */
export async function signIn(page: Page, username: string, password: string) {
  await page.goto("/auth/login");
  await page.getByTestId("username-input").fill(username);
  await page.getByTestId("password-input").fill(password);
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(/\/servers$/);
}

/** Moves a mock server one step along provisioning → waking → awake. */
export async function advanceMock(name: string) {
  const response = await fetch(`${MOCK_URL}/mock/servers/${name}/advance`, { method: "POST" });
  expect(response.ok).toBeTruthy();
}

/** Sets a mock server's state outright (and stops its automatic progression). */
export async function setMockState(name: string, state: string, playersOnline: number | null = null) {
  const response = await fetch(`${MOCK_URL}/mock/servers/${name}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ state, players_online: playersOnline }),
  });
  expect(response.ok).toBeTruthy();
}

/** Makes the mock answer wake and delete on a server with 502 { detail } (null clears it). */
export async function setMockClusterError(name: string, detail: string | null) {
  const response = await fetch(`${MOCK_URL}/mock/servers/${name}/cluster-error`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ detail }),
  });
  expect(response.ok).toBeTruthy();
}

/** Creates a server straight at the mock API; it comes back 202 in state `provisioning`. */
export async function createAtMock(token: string, name: string) {
  const response = await fetch(`${MOCK_URL}/api/v1/servers`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  expect(response.status).toBe(202);
}

/** Overrides what the mock's GET /api/v1/limits answers, until the next reset. */
export async function setMockLimits(limits: Record<string, number>) {
  const response = await fetch(`${MOCK_URL}/mock/limits`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(limits),
  });
  expect(response.ok).toBeTruthy();
}

/** How many requests have reached the mock's /api/v1/* so far. */
export async function mockApiCalls(): Promise<number> {
  const response = await fetch(`${MOCK_URL}/mock/api-calls`);
  expect(response.ok).toBeTruthy();
  return ((await response.json()) as { count: number }).count;
}

/** Switches the mock's plugin selection on or off, as DSH_PLUGIN_SELECTION does. */
export async function setMockPluginSelection(enabled: boolean) {
  const response = await fetch(`${MOCK_URL}/mock/plugins`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  expect(response.ok).toBeTruthy();
}

/**
 * Switches the mock's world export on or off, as DSH_WORLD_EXPORT does, and
 * sets how the next exports finish ({ snapshot } or { error }).
 */
export async function setMockWorldExport(enabled: boolean, outcome?: { snapshot?: string; error?: string }) {
  const response = await fetch(`${MOCK_URL}/mock/world-export`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled, outcome }),
  });
  expect(response.ok).toBeTruthy();
}

/**
 * Sets the mock's DSH_WORLD_THUMBNAILS ("off" or "manual") and how the next
 * thumbnail runs finish ({} or { error }).
 */
export async function setMockThumbnails(mode: "off" | "manual", outcome?: { error?: string }) {
  const response = await fetch(`${MOCK_URL}/mock/thumbnails`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode, outcome }),
  });
  expect(response.ok).toBeTruthy();
}

/** Switches the mock's Arbor server type on or off, as DSH_ARBOR does (RFC 0045). */
export async function setMockArbor(enabled: boolean) {
  const response = await fetch(`${MOCK_URL}/mock/arbor`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  expect(response.ok).toBeTruthy();
}

/** The player UUIDs the mock was asked to delete shared data for. */
export async function mockDeletedPlayers(): Promise<string[]> {
  const response = await fetch(`${MOCK_URL}/mock/deleted-players`);
  expect(response.ok).toBeTruthy();
  return (await response.json()) as string[];
}
