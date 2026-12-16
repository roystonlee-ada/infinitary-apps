import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { type ReadValue, readLines, zeroFill } from "@core/secrets/bringReaders";
import { SECRET_REQUEST_LIFETIME_MS } from "@core/secrets/requests";
import {
  SECRET_IMPORT_FILE_MAX_BYTES,
  SECRET_IMPORT_WORDS,
  type SecretImportAnswer,
  type SecretImportFact,
  type SecretImportInput,
  type SecretImportKeepInput,
  type SecretImportPick,
} from "@shared/secretImport";

/**
 * Importing secrets from a .env file (docs/secrets.md, "Importing from a .env
 * file"), the part that runs in the main process of the computer whose window
 * pressed Import. It reads the one file the system's Open dialog answered,
 * parses it with the bring's own reader, and holds the values as buffers
 * under a one-time id; the window gets the path, the names and one fact each.
 * Import sends only the ticked values, inside one request to the first mate's
 * computer, and every buffer is filled with zeros there and then, on Cancel,
 * when the window closes, when the hold expires and when the app quits.
 * Nothing is written and nothing survives a restart.
 */

const ENCRYPTED = Buffer.from("encrypted:");

type Held = {
  window: number;
  path: string;
  values: Map<string, Buffer>;
  timer: NodeJS.Timeout;
};

/** What the file holds, or why it is not read. */
export type EnvRead =
  | { refused: "too-large" | "unreadable" | "no-names" }
  | { names: { name: string; fact: SecretImportFact }[]; values: Map<string, Buffer> };

/**
 * Reads at most the cap's worth of one regular file and parses it. The file's
 * own bytes are filled with zeros before this answers; only the values a name
 * may be kept with stay, as buffers in the hold.
 */
export async function readEnvFile(path: string): Promise<EnvRead> {
  let bytes: Buffer | undefined;
  try {
    const file = await open(path, "r");
    try {
      const info = await file.stat();
      if (!info.isFile()) return { refused: "unreadable" };
      if (info.size > SECRET_IMPORT_FILE_MAX_BYTES) return { refused: "too-large" };
      bytes = Buffer.alloc(info.size);
      let filled = 0;
      while (filled < bytes.length) {
        const { bytesRead } = await file.read(bytes, filled, bytes.length - filled, filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      if (filled < bytes.length) bytes = bytes.subarray(0, filled);
    } finally {
      await file.close();
    }
  } catch {
    bytes?.fill(0);
    return { refused: "unreadable" };
  }
  const read = readLines(bytes);
  bytes.fill(0);
  if (read.size === 0) return { refused: "no-names" };
  const names: { name: string; fact: SecretImportFact }[] = [];
  const values = new Map<string, Buffer>();
  for (const [name, value] of read) {
    const fact = factOf(value);
    names.push({ name, fact });
    if (fact === "ok" && Buffer.isBuffer(value)) values.set(name, value);
    else zeroFill([value]);
  }
  return { names, values };
}

function factOf(value: ReadValue): SecretImportFact {
  if (!Buffer.isBuffer(value)) return value;
  return value.subarray(0, ENCRYPTED.length).equals(ENCRYPTED) ? "encrypted" : "ok";
}

/** What the main process asks of the first mate's computer: the core's own request. */
export type SendImport = (input: SecretImportInput) => Promise<SecretImportAnswer>;

export class EnvImports {
  private readonly held = new Map<string, Held>();

  constructor(
    private readonly lifetimeMs = SECRET_REQUEST_LIFETIME_MS,
    private readonly read: (path: string) => Promise<EnvRead> = readEnvFile,
  ) {}

  /** The window's press, with the path the system's dialog answered. */
  async pick(window: number, path: string): Promise<SecretImportPick> {
    const read = await this.read(path);
    if ("refused" in read) return { kind: "refused", why: read.refused };
    const id = randomUUID();
    const timer = setTimeout(() => this.drop(id), this.lifetimeMs);
    timer.unref();
    this.held.set(id, { window, path, values: read.values, timer });
    return { kind: "picked", id, path, names: read.names };
  }

  /**
   * Import: the held values leave the hold before anything is sent, so a
   * second press does nothing, and are filled with zeros once the request
   * ends. Only a name the file held as usable and the window ticked goes.
   */
  async keep(
    window: number,
    input: SecretImportKeepInput,
    send: SendImport,
  ): Promise<SecretImportAnswer> {
    const gone = { imported: false, kept: 0, changed: [], words: SECRET_IMPORT_WORDS.gone() };
    const held = this.held.get(input.id);
    if (!held || held.window !== window) return gone;
    this.held.delete(input.id);
    clearTimeout(held.timer);
    try {
      if (input.picks.some((pick) => !held.values.has(pick.name))) return gone;
      const items = input.picks.map((pick) => ({
        name: pick.name,
        value: (held.values.get(pick.name) as Buffer).toString("utf8"),
        ...(pick.replaces ? { replaces: pick.replaces } : {}),
      }));
      return await send({ file: held.path, place: input.place, items });
    } finally {
      zeroFill(held.values.values());
      held.values.clear();
    }
  }

  cancel(window: number, id: string): boolean {
    const held = this.held.get(id);
    if (!held || held.window !== window) return false;
    this.drop(id);
    return true;
  }

  /** A window closed: nothing it picked is kept. */
  closeWindow(window: number): void {
    for (const [id, held] of this.held) if (held.window === window) this.drop(id);
  }

  dropAll(): void {
    for (const id of [...this.held.keys()]) this.drop(id);
  }

  private drop(id: string): void {
    const held = this.held.get(id);
    if (!held) return;
    this.held.delete(id);
    clearTimeout(held.timer);
    zeroFill(held.values.values());
    held.values.clear();
  }
}
