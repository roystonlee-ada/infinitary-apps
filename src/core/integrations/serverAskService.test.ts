/**
 * A crewmate's ask for an MCP server at the integrations service
 * (docs/integrations.md, "Asking for a server"): what the ask refuses or
 * answers at once, what it hands the host to keep, and what each addition
 * of the asked address tells the waiting asks. The host's card and wakes
 * are `serverAskCards.test.ts`'s.
 */
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type IntegrationBinding, IntegrationSettingsStore, IntegrationsService } from ".";
import type { McpAddOutcome, ServerAskInput } from "./serverAsks";

const NOTES = "https://notes.example.com/mcp";
const REASON = "The brief asks for the meeting notes kept in Notes.";

/**
 * MCP servers added by address: one with a sign-in opens its page and waits
 * until the test signs in or the wait ends; `fail` refuses the next addition
 * with the server's own words.
 */
function mcpServers() {
  const rows: { id: string; name: string; runs: string }[] = [];
  let signIn: (() => void) | undefined;
  let refuse: string | undefined;
  const binding: IntegrationBinding = {
    kind: "mcp",
    many: true,
    connections: () =>
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        account: null,
        health: "ok" as const,
        runs: row.runs,
        actions: [
          {
            name: "list_notes",
            label: "List the notes",
            description: "Lists the notes.",
            effect: "reads" as const,
            input: z.object({}),
          },
        ],
      })),
    add: (input, claim, handle) =>
      new Promise<string>((resolve, reject) => {
        const { name, runs } = input as { name: string; runs: string };
        if (refuse) {
          reject(new Error(refuse));
          refuse = undefined;
          return;
        }
        const id = `mcp-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
        claim?.(id);
        const keep = () => {
          rows.push({ id, name, runs });
          resolve(id);
        };
        if (!handle) return keep();
        handle.signal.addEventListener("abort", () => reject(new Error("ended")));
        handle.opened({ page: "https://sign-in.example/authorize", again: async () => {} });
        signIn = keep;
      }),
    check: async () => {},
    remove: () => {},
    call: async () => ({ text: "answered" }),
  };
  return {
    binding,
    signIn: () => signIn?.(),
    fail: (why: string) => {
      refuse = why;
    },
  };
}

function world(options: { servers?: boolean; reader?: boolean } = {}) {
  const mcp = mcpServers();
  const asked: { taskId: string; ask: ServerAskInput }[] = [];
  const added: McpAddOutcome[] = [];
  const service = new IntegrationsService({
    bindings: [mcp.binding],
    store: new IntegrationSettingsStore(join(scratchDir("infinitary-server-ask-"), "integrations")),
    ...(options.servers === false
      ? {}
      : {
          servers: {
            ask: (taskId: string, ask: ServerAskInput) => {
              asked.push({ taskId, ask });
              const now = ask.signInNow === true;
              return {
                ...(now ? {} : { card: "mcp-server-ask-sa0123456789ab" }),
                joined: false,
                signingIn: now,
                begin: now,
              };
            },
            added: (outcome: McpAddOutcome) => {
              added.push(outcome);
            },
          },
        }),
    ...(options.reader ? { readers: { is: () => true, holds: () => {} } } : {}),
  });
  const ask = (name: string, runs: string, reason?: string) => {
    const add = service.forTask("task-1").add;
    if (!add) throw new Error("this task has no add");
    return add(name, runs, reason);
  };
  return { mcp, service, asked, added, ask };
}

describe("a crewmate's ask for an MCP server", () => {
  it("keeps an ask for an https address with its reason and opens its sign-in at once, with no card", async () => {
    const { mcp, service, asked, added, ask } = world();
    const answer = await ask("Notes", NOTES, `  ${REASON} `);
    expect(answer.refused).toBeUndefined();
    expect(answer.card).toBeUndefined();
    expect(answer.text).toContain("opened its sign-in page");
    expect(asked).toEqual([
      { taskId: "task-1", ask: { name: "Notes", runs: NOTES, reason: REASON, signInNow: true } },
    ]);
    expect(service.view().signingIn?.page).toBe("https://sign-in.example/authorize");
    mcp.signIn();
    await vi.waitFor(() =>
      expect(added).toEqual([
        { runs: NOTES, state: "connected", name: "Notes", actions: ["list_notes"] },
      ]),
    );
  });

  it("raises the card instead for Slack's address, and while another sign-in waits", async () => {
    const { service, asked, ask } = world();
    await ask("Slack", "https://mcp.slack.com/mcp", REASON);
    expect(asked.at(-1)?.ask.signInNow).toBeUndefined();
    void service.add("mcp", { name: "Other", runs: "https://other.example.com/mcp" }, true);
    await ask("Notes", NOTES, REASON);
    expect(asked.at(-1)?.ask.signInNow).toBeUndefined();
  });

  it("refuses a program, a plain http address elsewhere, a missing reason and a taken name, keeping nothing", async () => {
    const { service, asked, ask } = world();
    expect(await ask("Notes", "npx -y @example/notes", REASON)).toMatchObject({
      refused: "refused",
    });
    expect(await ask("Notes", "http://notes.example.com/mcp", REASON)).toMatchObject({
      refused: "refused",
    });
    expect(await ask("Notes", NOTES)).toMatchObject({ refused: "invalid" });
    expect(await ask("Notes", NOTES, "   ")).toMatchObject({ refused: "invalid" });
    const other = service.add("mcp", { name: "Notes", runs: "https://other.example.com/mcp" });
    await other;
    expect(await ask("Notes", NOTES, REASON)).toMatchObject({ refused: "refused" });
    expect(asked).toEqual([]);
  });

  it("takes plain http only for a server on this computer, as a sign-in does", async () => {
    const { asked, ask } = world();
    expect((await ask("Local notes", "http://127.0.0.1:4100/mcp", REASON)).refused).toBeUndefined();
    expect(asked.map((one) => one.ask.runs)).toEqual(["http://127.0.0.1:4100/mcp"]);
    expect(asked[0]?.ask.signInNow).toBe(true);
  });

  it("answers an address already connected with that row's name and keeps nothing", async () => {
    const { service, asked, ask } = world();
    await service.add("mcp", { name: "Team notes", runs: NOTES });
    const answer = await ask("Notes", "https://NOTES.example.com/mcp", REASON);
    expect(answer.refused).toBeUndefined();
    expect(answer.text).toContain("Team notes is already connected at that address");
    expect(asked).toEqual([]);
  });

  it("refuses an unsafe data reader and an app that keeps no asks", async () => {
    expect(await world({ reader: true }).ask("Notes", NOTES, REASON)).toMatchObject({
      refused: "refused",
    });
    expect(await world({ servers: false }).ask("Notes", NOTES, REASON)).toMatchObject({
      refused: "refused",
    });
  });
});

describe("what an addition of an asked address tells the asks", () => {
  it("names the connected row and its actions, however the server was added", async () => {
    const { service, added } = world();
    await service.add("mcp", { name: "Notes", runs: NOTES });
    expect(added).toEqual([
      { runs: NOTES, state: "connected", name: "Notes", actions: ["list_notes"] },
    ]);
  });

  it("says a form's sign-in was cancelled, timed out or failed, and says nothing for an addition outside the form", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { mcp, service, added } = world();
      const cancelled = service.add("mcp", { name: "Notes", runs: NOTES }, true, "form-1");
      service.cancelSignIn("form-1");
      await expect(cancelled).rejects.toThrow("The sign-in was cancelled.");

      const timing = service.add("mcp", { name: "Notes", runs: NOTES }, true, "form-2");
      const timedOut = timing.catch((error: Error) => error.message);
      // The 15 minutes `integrationsSignInTimedOut` promises in every language.
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      expect(await timedOut).toContain("timed out");

      mcp.fail("The sign-in was declined.");
      await expect(
        service.add("mcp", { name: "Notes", runs: NOTES }, true, "form-3"),
      ).rejects.toThrow("The sign-in was declined.");

      mcp.fail("The server did not answer.");
      await expect(service.add("mcp", { name: "Notes", runs: NOTES })).rejects.toThrow(
        "The server did not answer.",
      );

      expect(added).toEqual([
        { runs: NOTES, state: "cancelled" },
        { runs: NOTES, state: "timed-out" },
        { runs: NOTES, state: "failed", why: "The sign-in was declined." },
      ]);

      const signing = service.add("mcp", { name: "Notes", runs: NOTES }, true, "form-4");
      mcp.signIn();
      await signing;
      expect(added.at(-1)).toEqual({
        runs: NOTES,
        state: "connected",
        name: "Notes",
        actions: ["list_notes"],
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
