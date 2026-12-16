import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRET_IMPORT_WORDS } from "../../src/shared/secretImport";
import type { SecretsView } from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { settingsSection } from "./settings";
import { focusOn, pressKey } from "./windowKeys";

/**
 * The captain's ask to copy secrets from a .env file instead of saving each
 * one at a time (docs/secrets.md, "Importing from a .env file"): Import from
 * a .env file opens the system's Open dialog from the main process, the sheet
 * lists names and facts only, and Import keeps the ticked values.
 * Data: the first mate on `launchSecrets`' disposable custody, one invented
 * secret it already keeps, and an invented .env file in a scratch folder; the
 * Open dialog is a stand-in that answers that file's path.
 * Completion signal: the sheet's rows and their ticks, the Secrets view's
 * entries and history, and the page's text, which never holds a value.
 * Prerequisites: Electron and the built renderer; no account, native store or
 * network.
 */

const ENV = `# Shop service
export OPENAI_API_KEY="sk-proj-4f9a1c7e2b8d"
DATABASE_URL='postgres://shop:hunter2@localhost:5432/shop'
EMPTY_TOKEN=
SENTRY_DSN=encrypted:BDQ1Zm9vYmFyYmF6cXV4
`;

test("Import from a .env file keeps the ticked secrets and never shows a value", async () => {
  test.setTimeout(120_000);
  const app = await launchSecrets();
  try {
    const file = join(scratchDir("secrets-import-env-spec-"), ".env");
    writeFileSync(file, ENV);
    await app.app.evaluate(async (electron, path) => {
      electron.dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [path],
      })) as typeof electron.dialog.showOpenDialog;
      const secrets = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets;
      await secrets.put({
        label: "OPENAI_API_KEY",
        value: "invented-old-value",
        expectedVersion: 0,
        expectedRevision: null,
        environment: "",
      });
    }, file);
    const { page } = app;
    await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
    await pressKey(
      page.getByRole("tablist").first().getByRole("tab", { name: "Secrets", exact: true }),
      "Enter",
    );
    const section = settingsSection(page, "secrets");
    const importButton = section.locator("[data-secrets-import]");
    await expect(importButton).toBeEnabled();
    await focusOn(importButton);
    await pressKey(importButton, "Enter");

    const sheet = section.getByRole("form", { name: m.settingsSecretsImport() });
    await expect(sheet).toContainText(file);
    const row = (name: string) => sheet.locator(`[data-secret-import-row="${name}"]`);
    await expect(row("DATABASE_URL")).toBeChecked();
    await expect(row("OPENAI_API_KEY")).not.toBeChecked();
    await expect(sheet).toContainText(m.secretsBringReplaces({ version: "1" }));
    await expect(row("EMPTY_TOKEN")).toBeDisabled();
    await expect(row("SENTRY_DSN")).toBeDisabled();
    await expect(sheet).toContainText(SECRET_IMPORT_WORDS.cannot.encrypted());
    expect(await page.locator("body").innerText()).not.toContain("hunter2");
    expect(await page.locator("body").innerText()).not.toContain("sk-proj-4f9a1c7e2b8d");

    await sheet.getByRole("button", { name: m.settingsSecretsImportKeep(), exact: true }).click();
    await expect(section).toContainText(m.settingsSecretsImportDone({ count: "1" }));
    await expect(sheet).toHaveCount(0);

    const view = await app.app.evaluate(
      () =>
        (
          globalThis as SecretsJourneyGlobal
        ).secretsJourney.core.services.secrets.view() as Promise<SecretsView>,
    );
    expect(view.entries.map((entry) => entry.ref)).toEqual(
      expect.arrayContaining(["openai-api-key", "database-url"]),
    );
    expect(view.entries.find((entry) => entry.ref === "openai-api-key")?.version).toBe(1);
    expect(view.history.some((item) => item.brought === SECRET_IMPORT_WORDS.tool())).toBe(true);
    expect(JSON.stringify(view)).not.toContain("hunter2");
  } finally {
    await app.close();
  }
});
