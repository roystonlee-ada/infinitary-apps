import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SecretImportInput } from "@shared/secretImport";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EnvImports, readEnvFile } from "./secretEnvImport";

// The captain's ask: copy secrets from .env instead of saving each one at a time.
const ENV_FILE = `# Shop service
NODE_ENV=development
export OPENAI_API_KEY="sk-proj-4f9a1c7e2b8d"
DATABASE_URL='postgres://shop:hunter2@localhost:5432/shop'
STRIPE_SECRET_KEY=sk_test_51Hx9Zk2eZvKYlo2C

EMPTY_TOKEN=
SENTRY_DSN=encrypted:BDQ1Zm9vYmFyYmF6cXV4
`;

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "env-import-"));
  file = join(dir, ".env");
  await writeFile(file, ENV_FILE);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("readEnvFile", () => {
  it("names every variable with the fact the file itself gives it", async () => {
    const read = await readEnvFile(file);
    if ("refused" in read) throw new Error(`refused: ${read.refused}`);
    expect(read.names).toEqual([
      { name: "NODE_ENV", fact: "ok" },
      { name: "OPENAI_API_KEY", fact: "ok" },
      { name: "DATABASE_URL", fact: "ok" },
      { name: "STRIPE_SECRET_KEY", fact: "ok" },
      { name: "EMPTY_TOKEN", fact: "empty" },
      { name: "SENTRY_DSN", fact: "encrypted" },
    ]);
    expect(read.values.get("OPENAI_API_KEY")?.toString()).toBe("sk-proj-4f9a1c7e2b8d");
    expect(read.values.get("DATABASE_URL")?.toString()).toBe(
      "postgres://shop:hunter2@localhost:5432/shop",
    );
  });

  it("refuses a file with no NAME=value line and a folder", async () => {
    await writeFile(file, "# nothing here\n\n");
    expect(await readEnvFile(file)).toEqual({ refused: "no-names" });
    expect(await readEnvFile(dir)).toEqual({ refused: "unreadable" });
  });

  it("refuses a file over 8 MiB without reading it", async () => {
    await writeFile(file, `BIG=${"a".repeat(8 * 1024 * 1024)}\n`);
    expect(await readEnvFile(file)).toEqual({ refused: "too-large" });
  });
});

describe("EnvImports", () => {
  const sent: SecretImportInput[] = [];
  const answer = { imported: true, kept: 1, changed: [] };
  const send = async (input: SecretImportInput) => {
    sent.push(input);
    return answer;
  };
  beforeEach(() => {
    sent.length = 0;
  });

  it("gives the window the path, names and facts, never a value", async () => {
    const imports = new EnvImports();
    const picked = await imports.pick(1, file);
    expect(picked.kind).toBe("picked");
    expect(JSON.stringify(picked)).not.toContain("sk-proj-4f9a1c7e2b8d");
    expect(JSON.stringify(picked)).not.toContain("hunter2");
    imports.dropAll();
  });

  it("sends only the ticked values, once, and zero-fills what it held", async () => {
    const buffers: Buffer[] = [];
    const imports = new EnvImports(60_000, async (path) => {
      const read = await readEnvFile(path);
      if (!("refused" in read)) buffers.push(...read.values.values());
      return read;
    });
    const picked = await imports.pick(1, file);
    if (picked.kind !== "picked") throw new Error("not picked");
    const keep = { id: picked.id, place: "shop", picks: [{ name: "OPENAI_API_KEY" }] };
    expect(await imports.keep(1, keep, send)).toEqual(answer);
    expect(sent).toEqual([
      { file, place: "shop", items: [{ name: "OPENAI_API_KEY", value: "sk-proj-4f9a1c7e2b8d" }] },
    ]);
    expect(buffers.length).toBeGreaterThan(0);
    for (const buffer of buffers) expect(buffer.every((byte) => byte === 0)).toBe(true);
    const again = await imports.keep(1, keep, send);
    expect(again.imported).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("refuses another window's id, an unusable name and a cancelled import", async () => {
    const imports = new EnvImports();
    const picked = await imports.pick(1, file);
    if (picked.kind !== "picked") throw new Error("not picked");
    const keep = (name: string) => ({ id: picked.id, place: "", picks: [{ name }] });
    expect((await imports.keep(2, keep("OPENAI_API_KEY"), send)).imported).toBe(false);
    expect((await imports.keep(1, keep("EMPTY_TOKEN"), send)).imported).toBe(false);
    expect(sent).toHaveLength(0);
    const second = await imports.pick(1, file);
    if (second.kind !== "picked") throw new Error("not picked");
    expect(imports.cancel(1, second.id)).toBe(true);
    expect(
      (await imports.keep(1, { ...keep("OPENAI_API_KEY"), id: second.id }, send)).imported,
    ).toBe(false);
  });

  it("drops a hold when its window closes and when it expires", async () => {
    const imports = new EnvImports(20);
    const closed = await imports.pick(1, file);
    const expired = await imports.pick(2, file);
    if (closed.kind !== "picked" || expired.kind !== "picked") throw new Error("not picked");
    imports.closeWindow(1);
    await new Promise((resolve) => setTimeout(resolve, 60));
    for (const [window, id] of [
      [1, closed.id],
      [2, expired.id],
    ] as const)
      expect(
        (await imports.keep(window, { id, place: "", picks: [{ name: "NODE_ENV" }] }, send))
          .imported,
      ).toBe(false);
    expect(sent).toHaveLength(0);
  });
});
