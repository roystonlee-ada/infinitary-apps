import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

/**
 * A crewmate's asks for an MCP server it needs (docs/integrations.md,
 * "Asking for a server"): each names the server, its https address and the
 * crewmate's reason, kept until the server connects, the captain declines,
 * the sign-in the card's click started ends without it, or the task closes.
 *
 * One file, `userData/integrations/server-asks.json`, 0600 in a 0700
 * folder, written whole by this store alone. An unreadable file reads as
 * empty, which only lets a crewmate ask once more.
 */

const FILE = "server-asks.json";

const askSchema = z.object({
  id: z.string(),
  task: z.string(),
  name: z.string(),
  runs: z.string(),
  /** The address as two asks for one server compare it (`serverAddressKey`). */
  key: z.string(),
  reason: z.string(),
  at: z.number(),
  /** `signing-in` once the captain's Connect and sign in on its card started the sign-in. */
  state: z.enum(["asked", "signing-in"]),
});

export type ServerAsk = z.infer<typeof askSchema>;

/** What a crewmate's ask names: the server and why the task needs it. */
export type ServerAskInput = {
  name: string;
  runs: string;
  reason: string;
  /** The host connects and opens the sign-in itself, so the ask raises no card. */
  signInNow?: boolean;
};

/** What a crewmate's ask answers: the card it waits on, or that its sign-in already started. */
export type ServerAskAnswer = {
  card?: string;
  joined: boolean;
  signingIn: boolean;
  /** This ask is the one that starts the sign-in; later asks for the address only wait on it. */
  begin: boolean;
};

/**
 * What came of an MCP server the person's form added (`IntegrationsService.add`):
 * connected under the row's name with its actions, or ended without it.
 */
export type McpAddOutcome =
  | { runs: string; state: "connected"; name: string; actions: string[] }
  | { runs: string; state: "cancelled" | "timed-out" }
  | { runs: string; state: "failed"; why: string };

/**
 * An address as two asks for one server compare it: the URL's own spelling,
 * so a host's case or a bare root's missing slash names the same server.
 */
export function serverAddressKey(runs: string): string {
  try {
    return new URL(runs.trim()).href;
  } catch {
    return runs.trim();
  }
}

export class ServerAskStore {
  private asks: ServerAsk[];

  constructor(private readonly root: string) {
    this.asks = this.read();
  }

  all(): readonly ServerAsk[] {
    return this.asks;
  }

  /** The asks waiting on one address, oldest first. */
  forKey(key: string): ServerAsk[] {
    return this.asks.filter((ask) => ask.key === key);
  }

  /** Keep a new ask, or replace the one with its id. */
  keep(ask: ServerAsk): void {
    this.asks = [...this.asks.filter((kept) => kept.id !== ask.id), ask];
    this.write();
  }

  /** Mark these asks as waiting on the sign-in their card's click started. */
  signingIn(ids: readonly string[]): void {
    let moved = false;
    for (const ask of this.asks)
      if (ids.includes(ask.id) && ask.state !== "signing-in") {
        ask.state = "signing-in";
        moved = true;
      }
    if (moved) this.write();
  }

  /**
   * A sign-in ends with the app (`IntegrationsService` keeps no wait across
   * a restart), so an ask that waited on one waits on its card again.
   */
  resumeAsked(): void {
    if (!this.asks.some((ask) => ask.state === "signing-in")) return;
    for (const ask of this.asks) ask.state = "asked";
    this.write();
  }

  /** Take these asks away, answering the ones this store held. */
  take(ids: readonly string[]): ServerAsk[] {
    const taken = this.asks.filter((ask) => ids.includes(ask.id));
    if (taken.length === 0) return [];
    this.asks = this.asks.filter((ask) => !ids.includes(ask.id));
    this.write();
    return taken;
  }

  private read(): ServerAsk[] {
    try {
      return z.array(askSchema).parse(JSON.parse(readFileSync(join(this.root, FILE), "utf8")));
    } catch {
      return [];
    }
  }

  /** Write whole, never readable by anyone else even mid-write. */
  private write(): void {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const file = join(this.root, FILE);
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(this.asks)}\n`, { mode: 0o600 });
    renameSync(temp, file);
  }
}
