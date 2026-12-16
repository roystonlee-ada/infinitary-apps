import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRET_IMPORT_WORDS } from "../../src/shared/secretImport";
import type { SecretsView } from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { feedLine } from "./rails";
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

    await row("OPENAI_API_KEY").check();
    // The kept secret changes after the sheet opened: its replacement must not overwrite it.
    await app.app.evaluate(async () => {
      const secrets = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets;
      const kept = (await secrets.view()).entries.find((one) => one.ref === "openai-api-key");
      if (!kept) throw new Error("not kept");
      await secrets.put({
        ref: kept.ref,
        label: kept.label,
        value: "invented-changed-meanwhile",
        expectedVersion: kept.version,
        expectedRevision: kept.revision,
        environment: "",
      });
    });
    await sheet.getByRole("button", { name: m.settingsSecretsImportKeep(), exact: true }).click();
    await expect(section).toContainText(m.settingsSecretsImportDone({ count: "1" }));
    await expect(section).toContainText(
      m.settingsSecretsImportChanged({ names: "OPENAI_API_KEY" }),
    );
    await expect(sheet).toHaveCount(0);
    const homeView = () =>
      app.app.evaluate(
        () =>
          (
            globalThis as SecretsJourneyGlobal
          ).secretsJourney.core.services.secrets.view() as Promise<SecretsView>,
      );
    const versionOf = async (ref: string) =>
      (await homeView()).entries.find((entry) => entry.ref === ref)?.version;
    expect(await versionOf("database-url")).toBe(1);
    expect(await versionOf("openai-api-key")).toBe(2);

    await test.step("a second import replaces at the version it showed", async () => {
      await focusOn(importButton);
      await pressKey(importButton, "Enter");
      await expect(sheet).toContainText(m.secretsBringReplaces({ version: "2" }));
      await expect(row("DATABASE_URL")).not.toBeChecked();
      await row("OPENAI_API_KEY").check();
      await sheet.getByRole("button", { name: m.settingsSecretsImportKeep(), exact: true }).click();
      await expect(section).toContainText(m.settingsSecretsImportDone({ count: "1" }));
      expect(await versionOf("openai-api-key")).toBe(3);
      expect(await versionOf("database-url")).toBe(1);
    });

    const view = await homeView();
    const brought = view.history.filter((item) => item.brought === SECRET_IMPORT_WORDS.tool());
    expect(brought.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(brought)).toContain(file);
    expect(JSON.stringify(brought)).toContain("database-url");
    const everything = `${JSON.stringify(view)}${await page.content()}`;
    for (const value of ["hunter2", "sk-proj-4f9a1c7e2b8d", "invented-changed-meanwhile"])
      expect(everything).not.toContain(value);
  } finally {
    await app.close();
  }
});

test("a window on another computer reads the file there and keeps the ticked secrets on the first mate's computer", async () => {
  test.setTimeout(180_000);
  const pro = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: "MacBook Pro" } });
  let air: LaunchedApp | undefined;
  try {
    await pro.app.evaluate(async (_electron) => {
      const secrets = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets;
      await secrets.put({
        label: "STAGING_TOKEN",
        value: "invented-staging-value",
        expectedVersion: 0,
        expectedRevision: null,
        environment: "",
      });
    });
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchApp({ env: { INFINITARY_DEVICE_NAME: "MacBook Air" } });
    const file = join(scratchDir("secrets-import-window-spec-"), ".env");
    writeFileSync(file, ENV);
    await air.app.evaluate((electron, path) => {
      electron.dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [path],
      })) as typeof electron.dialog.showOpenDialog;
    }, file);
    const { page } = air;
    await page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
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
    await sheet.getByRole("button", { name: m.settingsSecretsImportKeep(), exact: true }).click();
    await expect(section).toContainText(m.settingsSecretsImportDone({ count: "2" }));
    const home = (await pro.app.evaluate(
      () =>
        (
          globalThis as SecretsJourneyGlobal
        ).secretsJourney.core.services.secrets.view() as Promise<SecretsView>,
    )) as SecretsView;
    expect(home.entries.map((entry) => entry.ref)).toEqual(
      expect.arrayContaining(["openai-api-key", "database-url"]),
    );
    await expect(
      feedLine(pro.page, m.secretsWindowImported({ computer: "MacBook Air" })),
    ).toBeVisible();
    const seen = `${JSON.stringify(home)}${await page.content()}${await pro.page.content()}`;
    for (const value of ["hunter2", "sk-proj-4f9a1c7e2b8d"]) expect(seen).not.toContain(value);
  } finally {
    await air?.close();
    await pro.close();
  }
});
