/**
 * A crewmate's ask for an MCP server as `ServerAsks` holds it
 * (docs/integrations.md, "Asking for a server"). Each case drives a real
 * CrewSupervisor through the crew harness (tests/helpers/crewHarness.ts)
 * with a real `ServerAskStore` in its folder, and reads the cards it shows
 * and what each task's crewmate is told.
 */
import { mcpServerArrival } from "@shared/integrationActions";
import { describe, expect, it, vi } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ServerAskStore } from "../integrations/serverAsks";
import { SERVER_ASK_ENDED_LEAD } from "./deliveryWakes";
import { SERVER_ASK_CARD } from "./serverAskCards";

fakeCrewTimersEachTest();

const NOTES = "https://notes.example.com/mcp";
const REASON = "The brief asks for the meeting notes kept in Notes.";

async function world() {
  const root = scratchDir("infinitary-server-asks-");
  const store = new ServerAskStore(root);
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, { serverAsks: store });
  const commission = async (title: string) => {
    const { taskId } = await h.supervisor.intake.commission({ title, intent: intentOf(title) });
    await tick();
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    return taskId;
  };
  const cards = () =>
    h.supervisor.cards.snapshot().filter((card) => card.id.startsWith(SERVER_ASK_CARD));
  return { root, store, crewmate, h, commission, cards };
}

/** The wakes about server asks that reached the crewmate, from prompt `since` on. */
function told(crewmate: FakeCrewmate, since: number): string[] {
  return crewmate.promptCalls
    .slice(since)
    .map(String)
    .filter((text) => text.includes(SERVER_ASK_ENDED_LEAD));
}

async function idle(crewmate: FakeCrewmate, taskId: string) {
  await tick();
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
}

// INA-11's approved plan, the captain's pick "Any crewmate, on the app's own
// card": a crewmate asks for a server, the app raises one card per server
// with the task, the full address and the reason, and each waiting task
// hears once how its ask ended.
describe("a crewmate's ask for an MCP server", () => {
  it("raises one card per server that a second task's ask joins, and connecting wakes each task once", async () => {
    const { h, crewmate, commission, cards } = await world();
    const first = await commission("Summarise the meeting notes");
    const second = await commission("File the notes' action items");

    const asked = h.supervisor.serverAsks.ask(first, {
      name: "Notes",
      runs: NOTES,
      reason: REASON,
    });
    expect(asked).toMatchObject({ joined: false, signingIn: false });
    const [card] = cards();
    expect(card).toMatchObject({
      id: asked.card,
      author: "host",
      taskId: first,
      title: "Add Notes?",
      answeredBy: "crewmate",
    });
    expect(card?.body).toContain(`<code class="inf-mono" dir="ltr">${NOTES}</code>`);
    expect(card?.body).toContain("Summarise the meeting notes");
    expect(card?.body).toContain(REASON);
    expect(
      card?.actions.map((action) => [action.id, action.label, action.default === true]),
    ).toEqual([
      ["connect", "Connect and sign in", true],
      ["not-now", "Not now", false],
    ]);
    expect(card?.actions[0]?.effect).toEqual({
      kind: "open",
      target: "settings",
      ...mcpServerArrival({ name: "Notes", runs: NOTES }),
    });

    // The same server, its host written in capitals: one card, both askers on it.
    const joined = h.supervisor.serverAsks.ask(second, {
      name: "Notes",
      runs: "https://NOTES.example.com/mcp",
      reason: "The action items live in Notes.",
    });
    expect(joined).toMatchObject({ card: asked.card, joined: true });
    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.body).toContain("File the notes' action items");
    expect(cards()[0]?.body).toContain("The action items live in Notes.");

    const since = crewmate.promptCalls.length;
    h.supervisor.serverAsks.added({
      runs: NOTES,
      state: "connected",
      name: "Notes",
      actions: ["list_notes", "add_note"],
    });
    await idle(crewmate, first);
    await idle(crewmate, second);
    // Told again, as when a later addition of the same address lands: nothing more.
    h.supervisor.serverAsks.added({ runs: NOTES, state: "connected", name: "Notes", actions: [] });
    await tick();

    const wakes = told(crewmate, since);
    expect(wakes).toHaveLength(2);
    for (const wake of wakes) {
      expect(wake).toContain(`${SERVER_ASK_ENDED_LEAD} Notes at`);
      expect(wake).toContain("the captain connected it");
      expect(wake).toContain("with actions list_notes, add_note");
    }
    expect(cards()).toEqual([]);
  });

  it("an ask the host signs in for raises no card and ends once on the connection", async () => {
    const { h, crewmate, commission, cards } = await world();
    const taskId = await commission("Summarise the meeting notes");
    const since = crewmate.promptCalls.length;
    const asked = h.supervisor.serverAsks.ask(taskId, {
      name: "Notes",
      runs: NOTES,
      reason: REASON,
      signInNow: true,
    });
    expect(asked).toMatchObject({ joined: false, signingIn: true, begin: true });
    expect(cards()).toEqual([]);
    const second = h.supervisor.serverAsks.ask(taskId, {
      name: "Notes",
      runs: NOTES,
      reason: REASON,
      signInNow: true,
    });
    expect(second.begin).toBe(false);
    h.supervisor.serverAsks.added({ runs: NOTES, state: "connected", name: "Notes", actions: [] });
    await idle(crewmate, taskId);
    expect(told(crewmate, since)).toHaveLength(1);
  });

  it("Not now ends every ask on its card with one wake each, and the card goes", async () => {
    const { h, crewmate, commission, cards, store } = await world();
    const taskId = await commission("Summarise the meeting notes");
    const { card } = h.supervisor.serverAsks.ask(taskId, {
      name: "Notes",
      runs: NOTES,
      reason: REASON,
    });
    const since = crewmate.promptCalls.length;

    h.supervisor.cardActions.act(card ?? "", "not-now");
    await idle(crewmate, taskId);
    h.supervisor.cardActions.act(card ?? "", "not-now");
    await tick();

    const wakes = told(crewmate, since);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toContain("the captain chose Not now, and nothing was added");
    expect(store.all()).toEqual([]);
    expect(cards()).toEqual([]);
  });

  it("Connect and sign in leaves the asks waiting on that sign-in, which a later ask joins, until it ends", async () => {
    const { h, crewmate, commission, cards, store } = await world();
    const first = await commission("Summarise the meeting notes");
    const second = await commission("File the notes' action items");
    const { card } = h.supervisor.serverAsks.ask(first, {
      name: "Notes",
      runs: NOTES,
      reason: REASON,
    });

    h.supervisor.cardActions.act(card ?? "", "connect");
    await tick();
    expect(store.all().map((ask) => ask.state)).toEqual(["signing-in"]);
    // Asked while the captain signs in: no second card, and the answer says so.
    expect(
      h.supervisor.serverAsks.ask(second, { name: "Notes", runs: NOTES, reason: "Action items." }),
    ).toMatchObject({ joined: true, signingIn: true });
    expect(cards()).toEqual([]);

    const since = crewmate.promptCalls.length;
    h.supervisor.serverAsks.added({ runs: NOTES, state: "cancelled" });
    await idle(crewmate, first);
    await idle(crewmate, second);
    const wakes = told(crewmate, since);
    expect(wakes).toHaveLength(2);
    for (const wake of wakes) expect(wake).toContain("the captain cancelled the sign-in");
    expect(store.all()).toEqual([]);
  });

  it("says why for a sign-in that timed out or failed, and leaves an ask nobody started a sign-in for waiting", async () => {
    const { h, crewmate, commission, cards, store } = await world();
    const timing = await commission("Summarise the meeting notes");
    const failing = await commission("Read the wiki");
    const waiting = await commission("Read the tracker");
    const wiki = "https://wiki.example.com/mcp";
    const timed = h.supervisor.serverAsks.ask(timing, {
      name: "Notes",
      runs: NOTES,
      reason: REASON,
    });
    const failed = h.supervisor.serverAsks.ask(failing, {
      name: "Wiki",
      runs: wiki,
      reason: "The wiki.",
    });
    h.supervisor.serverAsks.ask(waiting, {
      name: "Tracker",
      runs: "https://tracker.example.com/mcp",
      reason: "The tracker.",
    });
    h.supervisor.cardActions.act(timed.card ?? "", "connect");
    h.supervisor.cardActions.act(failed.card ?? "", "connect");
    await tick();
    const since = crewmate.promptCalls.length;

    h.supervisor.serverAsks.added({ runs: NOTES, state: "timed-out" });
    h.supervisor.serverAsks.added({ runs: wiki, state: "failed", why: "The person declined." });
    // The tracker's form ended too, but nobody pressed its card: its ask waits on.
    h.supervisor.serverAsks.added({ runs: "https://tracker.example.com/mcp", state: "cancelled" });
    await idle(crewmate, timing);
    await idle(crewmate, failing);

    const wakes = told(crewmate, since);
    expect(wakes).toHaveLength(2);
    expect(wakes.find((wake) => wake.includes("Notes"))).toContain(
      "the sign-in page never came back within 15 minutes",
    );
    expect(wakes.find((wake) => wake.includes("Wiki"))).toContain(
      "the sign-in failed, and nothing was added: The person declined.",
    );
    expect(store.all().map((ask) => ask.name)).toEqual(["Tracker"]);
    expect(cards().map((card) => card.title)).toEqual(["Add Tracker?"]);
  });

  it("drops a closing task's ask and draws the card again for the task still asking", async () => {
    const { h, crewmate, commission, cards, store } = await world();
    const first = await commission("Summarise the meeting notes");
    const second = await commission("File the notes' action items");
    h.supervisor.serverAsks.ask(first, { name: "Notes", runs: NOTES, reason: REASON });
    h.supervisor.serverAsks.ask(second, { name: "Notes", runs: NOTES, reason: "Action items." });
    const since = crewmate.promptCalls.length;

    h.tasks.close(first, { status: "dropped", reason: "cancelled", actor: "firstmate" });
    await tick();
    expect(store.all().map((ask) => ask.task)).toEqual([second]);
    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.taskId).toBe(second);
    expect(cards()[0]?.body).not.toContain("Summarise the meeting notes");

    h.tasks.close(second, { status: "dropped", reason: "cancelled", actor: "firstmate" });
    await tick();
    expect(store.all()).toEqual([]);
    expect(cards()).toEqual([]);
    expect(told(crewmate, since)).toEqual([]);
  });

  it("brings an ask that waited on a sign-in back to its card after a restart", async () => {
    const { root, h, commission, cards } = await world();
    const taskId = await commission("Summarise the meeting notes");
    const { card } = h.supervisor.serverAsks.ask(taskId, {
      name: "Notes",
      runs: NOTES,
      reason: REASON,
    });
    h.supervisor.cardActions.act(card ?? "", "connect");
    await tick();
    expect(cards()).toEqual([]);

    expect(new ServerAskStore(root).all().map((ask) => ask.state)).toEqual(["signing-in"]);
    const restarted = reboot(
      { paths: h.paths, db: h.db, workspace: h.workspace },
      async () => fakeCrewmate(),
      { serverAsks: new ServerAskStore(root) },
    );
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    await tick();

    expect(new ServerAskStore(root).all().map((ask) => ask.state)).toEqual(["asked"]);
    expect(
      restarted.cards
        .snapshot()
        .filter((shown) => shown.id.startsWith(SERVER_ASK_CARD))
        .map((shown) => shown.title),
    ).toEqual(["Add Notes?"]);
  });
});
