import { expect, type Page, test } from "@playwright/test";
import { SERVER_ASK_ENDED_LEAD } from "../../src/core/orchestrator/deliveryWakes";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATIONS_MCP_WORDS } from "../../src/shared/integrations";
import { serveSignInNotes } from "../helpers/mcpSignInStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import { offeredCard } from "./handoverCards";
import { askFirstmate } from "./lastTurn";
import type { LaunchedApp } from "./launch";
import { APP_CATALOG_PROMPT_MARKER, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { readSavedData } from "./savedData";
import {
  mcpServerAsk,
  SERVER_ASK_HEARD,
  SERVER_ASK_MARKER,
  SERVER_ASK_NAME,
} from "./scenarios/mcpServerAsk";
import { launchSecrets } from "./secretsHarness";
import { settingsSection } from "./settings";

let launched: LaunchedApp | undefined;

/** Stand in for the system browser: record each page the app opens there. */
async function recordBrowser(launchedApp: LaunchedApp) {
  await launchedApp.app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
    shell.openExternal = async (url: string) => {
      opened.push(url);
    };
  });
  return () =>
    launchedApp.app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);
}

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

const titles = (page: Page) =>
  page.evaluate(async () => (await window.infinitary.cards.list()).map((card) => card.title));

/** What the asking crewmate reported, from the task record. */
function reported(userDataDir: string): string[] {
  return readSavedData(userDataDir, (db) =>
    (
      db
        .prepare("SELECT text FROM task_events WHERE text LIKE ? ORDER BY at, id")
        .all(`${SERVER_ASK_HEARD}%`) as { text: string }[]
    ).map((row) => row.text),
  );
}

/**
 * A crewmate asks for an MCP server it needs and the captain's one click on
 * the app's card signs in (docs/integrations.md, "Asking for a server";
 * INA-11's approved plan, the captain's pick "Any crewmate, on the app's own
 * card", and the captain's words: "why do i have to manually open settings
 * and add a mcp server?").
 *
 * - Promised result: the crewmate's `add` raises no card: the app adds the
 *   server and opens its sign-in page in the browser; once the browser
 *   comes back the row connects, and the crewmate hears once that it
 *   connected, with the server's actions.
 * - Data: the stand-in notes server behind its sign-in
 *   (`tests/helpers/mcpSignInStandIn.ts`), both on this computer.
 * - Completion signal: the row's tools, and the crewmate's report quoting
 *   its `mcp-server-ask-ended` wake.
 * - Platform prerequisites: none beyond the app; the system browser is a
 *   recorder, and the test follows the page itself the way a browser does.
 * - Shared resources: none; the app, its folder, its Secrets and the
 *   servers are this test's own.
 */
test("a crewmate's ask for an MCP server opens its sign-in by itself and wakes the crewmate once", async () => {
  test.setTimeout(240_000);
  const userDataDir = scratchDir("infinitary-server-ask-");
  const stand = await serveSignInNotes("modern");
  try {
    launched = await launchSecrets({ userDataDir, scenarios: [mcpServerAsk(stand.url)] });
    const { page } = launched;
    const opened = await recordBrowser(launched);
    const title = m.integrationsServerAskTitle({ name: SERVER_ASK_NAME });

    await test.step("the crewmate's ask opens the server's sign-in page by itself, with no card", async () => {
      const input = promptInput(page);
      await input.click();
      await input.fill(`${SPAWN_PROMPT_MARKER} ${SERVER_ASK_MARKER}`);
      await input.press("Enter");
      await expect.poll(async () => (await opened()).length, { timeout: 90_000 }).toBe(1);
      expect((await opened())[0]?.startsWith(`${stand.issuer}/authorize?`)).toBe(true);
      expect(await titles(page)).not.toContain(title);
    });

    await test.step("the browser comes back, the row connects and the crewmate hears it once", async () => {
      const [signInPage = ""] = await opened();
      expect(await stand.browse(signInPage)).toContain(
        m.integrationsSignInPageSignedIn({ name: SERVER_ASK_NAME }),
      );
      const tab = settingsSection(page, "integrations");
      const row = tab.locator("[data-integration-row]").filter({ hasText: SERVER_ASK_NAME });
      await expect(row).toContainText(INTEGRATIONS_MCP_WORDS.connected, { timeout: 30_000 });
      await expect.poll(() => reported(userDataDir), { timeout: 90_000 }).toHaveLength(1);
      const [heard = ""] = reported(userDataDir);
      expect(heard).toContain(`${SERVER_ASK_ENDED_LEAD} ${SERVER_ASK_NAME} at ${stand.url}`);
      expect(heard).toContain("the captain connected it");
      expect(heard).toContain("add_note");
      expect(stand.clients.size).toBe(1);
      expect(await titles(page)).not.toContain(title);
    });
  } finally {
    await launched?.close();
    launched = undefined;
    await stand.close();
  }
});

/**
 * The first mate's card for an MCP server that signs in starts the sign-in
 * on the captain's one click (docs/integrations.md, "MCP servers that sign
 * in"; the captain's words: "why do i have to manually open settings and add
 * a mcp server?").
 *
 * - Promised result: the card's one button, Connect and sign in, opens
 *   Settings with the MCP form filled in and the server's sign-in page open
 *   in the browser, with no second press; the first mate's turn itself opens
 *   nothing.
 * - Data: the stand-in notes server behind its sign-in
 *   (`tests/helpers/mcpSignInStandIn.ts`), both on this computer.
 * - Completion signal: the form's waiting line and one page opened at the
 *   sign-in's address.
 * - Platform prerequisites: none beyond the app; the system browser is a
 *   recorder.
 * - Shared resources: none; the app, its folder, its Secrets and the
 *   servers are this test's own.
 */
test("the first mate's offer of an MCP server at an address opens its sign-in with no card", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-server-card-");
  const stand = await serveSignInNotes("modern");
  try {
    launched = await launchSecrets({ userDataDir });
    const { page } = launched;
    const opened = await recordBrowser(launched);
    const value = { kind: "mcp", name: SERVER_ASK_NAME, runs: stand.url };
    const _current = await page.evaluate(() => window.infinitary.integrations.list());
    const current = await page.evaluate(() => window.infinitary.integrations.list());
    const offer = offeredCard("integration-add", value, current);
    await askFirstmate(
      page,
      APP_CATALOG_PROMPT_MARKER + JSON.stringify({ action: "integration-add", value }),
    );
    await expect.poll(async () => (await opened()).length, { timeout: 90_000 }).toBe(1);
    expect((await opened())[0]?.startsWith(`${stand.issuer}/authorize?`)).toBe(true);
    expect(await titles(page)).not.toContain(offer.title);
  } finally {
    await launched?.close();
    launched = undefined;
    await stand.close();
  }
});
