import { SECRET_IMPORT_WORDS } from "@shared/secretImport";
import { SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../askedFromAView";
import type { SecretChangeElsewhere } from "./fromAWindow";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

const FILE = "/Users/sam/work/shop/.env";

function fixture() {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-import-env-");
  const elsewhere: SecretChangeElsewhere[] = [];
  const settings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
        environment: () => ({}),
        authentication: { available: async () => true, confirm: async () => true },
      }),
    raise: () => {},
    withdraw: () => {},
    changed: () => {},
    changedElsewhere: (change) => {
      elsewhere.push(change);
    },
    homeName: () => "MacBook Pro",
  });
  return { settings, elsewhere };
}

// Intent: the captain's ask to copy secrets from a .env file instead of saving
// each one at a time (docs/secrets.md, "Importing from a .env file").
describe("Import from a .env file", () => {
  it("keeps each ticked value under a reference made from its name, and names the file in history", async () => {
    const { settings } = fixture();
    const answer = await settings.importEnv({
      file: FILE,
      place: "shop",
      items: [
        { name: "OPENAI_API_KEY", value: "sk-proj-4f9a1c7e2b8d" },
        { name: "STRIPE_SECRET_KEY", value: "sk_test_51Hx9Zk2eZvKYlo2C" },
      ],
    });
    expect(answer).toEqual({ imported: true, kept: 2, changed: [] });
    const view = await settings.view();
    expect(view.entries.map((entry) => [entry.ref, entry.label, entry.environment])).toEqual(
      expect.arrayContaining([
        ["openai-api-key", "OPENAI_API_KEY", "shop"],
        ["stripe-secret-key", "STRIPE_SECRET_KEY", "shop"],
      ]),
    );
    const brought = view.history.find((item) => item.brought);
    expect(brought?.brought).toBe(SECRET_IMPORT_WORDS.tool());
    expect(JSON.stringify(view)).not.toContain("sk-proj-4f9a1c7e2b8d");
    expect(JSON.stringify(view)).not.toContain("sk_test_51Hx9Zk2eZvKYlo2C");
  });

  it("replaces a kept name only at the exact version and record the sheet showed", async () => {
    const { settings } = fixture();
    const first = { file: FILE, place: "shop" };
    await settings.importEnv({
      ...first,
      items: [{ name: "OPENAI_API_KEY", value: "sk-proj-old" }],
    });
    const [kept] = (await settings.view()).entries.filter((one) => one.ref === "openai-api-key");
    if (!kept) throw new Error("not kept");
    const replaces = { ref: kept.ref, version: kept.version, revision: kept.revision };
    expect(
      await settings.importEnv({
        ...first,
        items: [{ name: "OPENAI_API_KEY", value: "sk-proj-new", replaces }],
      }),
    ).toEqual({ imported: true, kept: 1, changed: [] });
    const stale = await settings.importEnv({
      ...first,
      items: [{ name: "OPENAI_API_KEY", value: "sk-proj-newer", replaces }],
    });
    expect(stale).toEqual({ imported: true, kept: 0, changed: ["OPENAI_API_KEY"] });
    const after = (await settings.view()).entries.find((one) => one.ref === "openai-api-key");
    expect(after?.version).toBe(kept.version + 1);
  });

  it("leaves a name that arrived as new but is kept now, and never makes a second reference", async () => {
    const { settings } = fixture();
    const input = { file: FILE, place: "", items: [{ name: "NODE_TOKEN", value: "abc123" }] };
    await settings.importEnv(input);
    expect(await settings.importEnv(input)).toEqual({
      imported: true,
      kept: 0,
      changed: ["NODE_TOKEN"],
    });
    expect(
      (await settings.view()).entries.filter((one) => one.label === "NODE_TOKEN"),
    ).toHaveLength(1);
  });

  it("gives another window one feed line and the first mate's own window none", async () => {
    const own = fixture();
    await own.settings.importEnv({
      file: FILE,
      place: "",
      items: [{ name: "A_KEY", value: "v1" }],
    });
    expect(own.elsewhere).toEqual([]);
    const other = fixture();
    await other.settings.importEnv({
      file: FILE,
      place: "",
      items: [{ name: "FIRST_KEY", value: "v0" }],
    });
    await asAView(
      () =>
        other.settings.importEnv({
          file: FILE,
          place: "",
          items: [{ name: "A_KEY", value: "v1" }],
        }),
      { view: "paired-macbook-air" },
    );
    expect(other.elsewhere).toMatchObject([{ kind: "imported", count: 1 }]);
  });

  it("keeps nothing and says why where storage cannot take a value", async () => {
    const input = { file: FILE, place: "", items: [{ name: "A_KEY", value: "v1" }] };
    const closed = new SecretsSettings({
      raise: () => {},
      withdraw: () => {},
      changed: () => {},
      homeName: () => "MacBook Pro",
    });
    expect(await closed.importEnv(input)).toEqual({
      imported: false,
      kept: 0,
      changed: [],
      words: SECRETS_WORDS.disabled,
    });
    const failing = new SecretsSettings({
      open: async () => {
        throw new Error("storage is locked");
      },
      raise: () => {},
      withdraw: () => {},
      changed: () => {},
      homeName: () => "MacBook Pro",
    });
    expect(await failing.importEnv(input)).toEqual({
      imported: false,
      kept: 0,
      changed: [],
      words: SECRETS_WORDS.unavailable,
    });
  });
});
