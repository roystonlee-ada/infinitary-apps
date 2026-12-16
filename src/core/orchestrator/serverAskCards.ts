import { randomBytes } from "node:crypto";
import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { mcpServerArrival } from "@shared/integrationActions";
import { INTEGRATION_ASK_WORDS } from "@shared/integrations";
import {
  type McpAddOutcome,
  type ServerAsk,
  type ServerAskAnswer,
  type ServerAskInput,
  type ServerAskStore,
  serverAddressKey,
} from "../integrations/serverAsks";
import { TaskService } from "../tasks/taskService";
import type { CardService } from "./cardService";
import { escapeCardText } from "./cardText";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { HOST_CARD_PRIORITY } from "./hostCards";

/** Each server ask card's id starts with this, then the first waiting ask's id. */
export const SERVER_ASK_CARD = "mcp-server-ask-";

/**
 * How a crewmate's ask for an MCP server ended, as its wake says it
 * (`mcp-server-ask-ended`): the server's name and address, the connected
 * row's actions, or why nothing was added.
 */
export type ServerAskEnded = {
  ask: string;
  server: string;
  runs: string;
  state: "connected" | "declined" | "cancelled" | "timed-out" | "failed";
  /** The connected row's action names. */
  actions?: string[];
  /** A failed sign-in's own words. */
  why?: string;
};

export type ServerAsksHost = {
  readonly cards: CardService;
  /** Tell one task once how its ask ended (`CrewSteer.serverAskEnded`). */
  ended: (taskId: string, ended: ServerAskEnded) => void;
};

/**
 * A crewmate's asks for an MCP server (docs/integrations.md, "Asking for a
 * server"): the app's own card per address, which a later ask for the same
 * address joins, the captain's click on it, and the one wake each waiting
 * task hears when the server connects or the ask ends without it.
 */
export class ServerAsks {
  /** The card up for each address, so one whose first ask went is taken down. */
  private readonly shown = new Map<string, string>();
  private readonly unsubscribeTasks: () => void;

  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: ServerAsksHost,
  ) {
    // A closing task's asks go with it (`taskClosed`); a task with none costs one lookup.
    this.unsubscribeTasks = options.tasks.onChange(({ taskIds }) => {
      const asking = new Set(this.store?.all().map((ask) => ask.task));
      for (const taskId of taskIds)
        if (asking.has(taskId) && !this.open(taskId)) this.taskClosed(taskId);
    });
  }

  dispose(): void {
    this.unsubscribeTasks();
  }

  private get store(): ServerAskStore | undefined {
    return this.options.serverAsks;
  }

  /**
   * Keep a crewmate's ask and raise or redraw its address's card. A task's
   * second ask for an address replaces its reason rather than adding a row,
   * and an ask arriving while the captain signs in to that address waits on
   * that sign-in instead of raising a second card for it.
   */
  ask(taskId: string, input: ServerAskInput): ServerAskAnswer {
    const store = this.store;
    if (!store) throw new Error("Asking for an MCP server is not open in this app.");
    const key = serverAddressKey(input.runs);
    const others = store.forKey(key).filter((ask) => ask.task !== taskId);
    const own = store.forKey(key).find((ask) => ask.task === taskId);
    const waitingOnSignIn = store.forKey(key).some((ask) => ask.state === "signing-in");
    const ask: ServerAsk = own
      ? { ...own, name: input.name, reason: input.reason }
      : {
          id: `sa${randomBytes(6).toString("hex")}`,
          task: taskId,
          name: input.name,
          runs: input.runs.trim(),
          key,
          reason: input.reason,
          at: this.options.now?.() ?? Date.now(),
          state: waitingOnSignIn || input.signInNow ? "signing-in" : "asked",
        };
    store.keep(ask);
    const card = this.draw(key);
    return {
      ...(card ? { card } : {}),
      joined: own !== undefined || others.length > 0,
      signingIn: ask.state === "signing-in",
      begin: ask.state === "signing-in" && !waitingOnSignIn,
    };
  }

  /**
   * The captain's click on a server ask card: Connect and sign in leaves its
   * asks waiting on the sign-in it starts; Not now ends each with its wake.
   */
  chose(cardId: string, declined: boolean): void {
    const store = this.store;
    if (!store || !cardId.startsWith(SERVER_ASK_CARD)) return;
    const first = store.all().find((ask) => ask.id === cardId.slice(SERVER_ASK_CARD.length));
    if (!first) return;
    this.shown.delete(first.key);
    const waiting = store.forKey(first.key).filter((ask) => ask.state === "asked");
    if (!declined) {
      store.signingIn(waiting.map((ask) => ask.id));
      return;
    }
    for (const ask of store.take(waiting.map((one) => one.id)))
      this.host.ended(ask.task, endedOf(ask, { state: "declined" }));
  }

  /**
   * An MCP server the captain's form added, or whose addition ended: once
   * connected, every ask for its address ends and its card comes down; an
   * ended sign-in ends only the asks whose card's click started one.
   */
  added(outcome: McpAddOutcome): void {
    const store = this.store;
    if (!store) return;
    const key = serverAddressKey(outcome.runs);
    const ending = store
      .forKey(key)
      .filter((ask) => outcome.state === "connected" || ask.state === "signing-in");
    for (const ask of store.take(ending.map((one) => one.id)))
      this.host.ended(
        ask.task,
        outcome.state === "connected"
          ? {
              ...endedOf(ask, { state: "connected" }),
              server: outcome.name,
              actions: outcome.actions,
            }
          : endedOf(
              ask,
              outcome.state === "failed"
                ? { state: "failed", why: outcome.why }
                : { state: outcome.state },
            ),
      );
    if (outcome.state === "connected") this.draw(key);
  }

  /** A closed task's asks go, and their cards are drawn again for the asks left. */
  taskClosed(taskId: string): void {
    const store = this.store;
    if (!store) return;
    const gone = store.take(
      store
        .all()
        .filter((ask) => ask.task === taskId)
        .map((ask) => ask.id),
    );
    for (const key of new Set(gone.map((ask) => ask.key))) this.draw(key);
  }

  /**
   * At start: an ask whose sign-in the stop ended waits on its card again,
   * an ask of a task closed meanwhile goes, and each address's card is drawn.
   */
  start(): void {
    const store = this.store;
    if (!store) return;
    store.resumeAsked();
    const closed = store.all().filter((ask) => !this.open(ask.task));
    store.take(closed.map((ask) => ask.id));
    for (const key of new Set(store.all().map((ask) => ask.key))) this.draw(key);
  }

  private open(taskId: string): boolean {
    const task = this.options.tasks.get(taskId);
    return task !== undefined && !TaskService.isClosed(task);
  }

  /**
   * Draw an address's card from its asks still waiting on it, on the first
   * one's task; none left takes it down. Answers the card up.
   */
  private draw(key: string): string | undefined {
    const waiting = (this.store?.forKey(key) ?? []).filter(
      (ask) => ask.state === "asked" && this.open(ask.task),
    );
    const before = this.shown.get(key);
    const first = waiting[0];
    const id = first ? `${SERVER_ASK_CARD}${first.id}` : undefined;
    if (before && before !== id) this.host.cards.takeDown(before, "no-asks-left");
    if (!first || !id) {
      this.shown.delete(key);
      return undefined;
    }
    const revise = this.host.cards.get(id) !== undefined;
    this.host.cards.put(this.card(id, waiting), revise ? { revise: true } : {});
    this.shown.set(key, id);
    return id;
  }

  private card(id: string, waiting: readonly ServerAsk[]): Card {
    const text = escapeCardText;
    const first = waiting[0] as ServerAsk;
    const askers = waiting.map((ask) => {
      const title = this.options.tasks.get(ask.task)?.title ?? ask.task;
      return [
        `<section data-inf-server-asker="${text(ask.task)}">`,
        `<p>${text(m.integrationsServerAskAsked({ task: title }))}</p>`,
        `<p class="inf-muted">${text(INTEGRATION_ASK_WORDS.reason)}</p>`,
        `<blockquote dir="auto">${text(ask.reason)}</blockquote>`,
        "</section>",
      ].join("");
    });
    return {
      id,
      taskId: first.task,
      author: "host",
      priority: HOST_CARD_PRIORITY,
      title: m.integrationsServerAskTitle({ name: first.name }),
      meta: this.options.tasks.get(first.task)?.title ?? first.task,
      // Words written with a button go to the first asker's crewmate, which
      // hears how its ask ended on its own wake.
      answeredBy: "crewmate",
      body: [
        `<dl class="inf-ask-facts" data-inf-server-ask="${text(first.key)}">`,
        `<dt>${text(m.integrationsServerAskAddress())}</dt>`,
        `<dd><code class="inf-mono" dir="ltr">${text(first.runs)}</code></dd>`,
        "</dl>",
        ...askers,
        `<p>${text(m.integrationsServerAskSignIn({ name: first.name }))}</p>`,
      ].join(""),
      actions: [
        {
          id: "connect",
          label: m.integrationsMcpConnectAndSignIn(),
          variant: "primary",
          default: true,
          effect: {
            kind: "open",
            target: "settings",
            ...mcpServerArrival({ name: first.name, runs: first.runs }),
          },
        },
        {
          id: "not-now",
          label: m.integrationsMcpOfferNotNow(),
          variant: "secondary",
          declines: true,
        },
      ],
      status: "ready",
      createdAt: first.at,
    };
  }
}

function endedOf(
  ask: ServerAsk,
  how: Pick<ServerAskEnded, "state"> & { why?: string },
): ServerAskEnded {
  return {
    ask: ask.id,
    server: ask.name,
    runs: ask.runs,
    state: how.state,
    ...(how.why !== undefined ? { why: how.why } : {}),
  };
}
