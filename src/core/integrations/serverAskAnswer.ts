import { askableMcpAddress } from "@shared/integrationActions";
import { type IntegrationsView, integrationMcpAddSchema } from "@shared/integrations";
import { isSlackAddress } from "@shared/slack";
import { zodRefusal } from "@shared/zodRefusal";
import type { IntegrationAnswer } from "./binding";
import { INTEGRATIONS_COMMAND } from "./commandWords";
import { READER_WORDS } from "./readerReach";
import { type McpAddOutcome, serverAddressKey } from "./serverAsks";
import type { IntegrationsServiceOptions } from "./serviceTypes";

/** What a crewmate's ask for an MCP server reads of the integrations service. */
export type ServerAskReach = {
  readonly readers?: IntegrationsServiceOptions["readers"];
  readonly servers?: IntegrationsServiceOptions["servers"];
  readonly view: () => IntegrationsView;
  /** A start for adding the server and opening its sign-in, or none while another sign-in waits. */
  readonly connect?: (server: { name: string; runs: string }) => (() => void) | undefined;
};

/**
 * A task's crewmate asks the captain to add an MCP server (docs/integrations.md,
 * "Asking for a server"): only a web address (`askableMcpAddress`), never a
 * program, which runs code on this computer and stays the first mate's to
 * add; an address already connected answers with its name, and anything else
 * is kept for the host's card. The sign-in itself stays the captain's.
 * Every answer is served to the crew, so its words stay English.
 */
export function askServer(
  reach: ServerAskReach,
  taskId: string,
  ask: { name: string; runs: string; reason: string | undefined },
): IntegrationAnswer {
  const refused = (text: string): IntegrationAnswer => ({ text, refused: "refused" });
  // i18n-exempt: served to the crew
  if (reach.readers?.is(taskId)) return refused(`Refused: ${READER_WORDS.serverAsk}`);
  const servers = reach.servers;
  if (!servers)
    // i18n-exempt: served to the crew
    return refused(
      "Refused: asking for an MCP server is not open in this app; report the server you need.",
    );
  const parsed = integrationMcpAddSchema.safeParse({ name: ask.name, runs: ask.runs });
  if (!parsed.success) return { text: zodRefusal(parsed.error), refused: "invalid" };
  const server = parsed.data;
  if (!askableMcpAddress(server.runs))
    return refused(
      // i18n-exempt: served to the crew
      "Refused: only an MCP server at an https address, or plain http on this computer, can be asked for here. A program server runs code on this computer, so report its command to the first mate, who adds it through integration-add-mcp.",
    );
  const reason = ask.reason?.trim();
  if (!reason)
    return {
      // i18n-exempt: served to the crew
      text: "Not asked: the captain's card shows why the task needs this server. Ask again with --reason.",
      refused: "invalid",
    };
  const view = reach.view();
  if (!view.addable.some((entry) => entry.kind === "mcp"))
    // i18n-exempt: served to the crew
    return refused("Refused: MCP servers cannot be added in this version of the app.");
  const key = serverAddressKey(server.runs);
  const connected = view.integrations.find(
    (row) => row.kind === "mcp" && row.runs !== undefined && serverAddressKey(row.runs) === key,
  );
  if (connected)
    return {
      // i18n-exempt: served to the crew
      text: `${connected.name} is already connected at that address. Run \`${INTEGRATIONS_COMMAND} show ${connected.name}\` for its actions; nothing was asked.`,
    };
  const named = view.integrations.find((row) => row.name === server.name);
  if (named)
    return refused(
      // i18n-exempt: served to the crew
      `Refused: a connection named ${named.name} is already added at another address. Ask again under another name.`,
    );
  // Slack signs in only with the captain's own app, and a sign-in already
  // waiting would be ended by a second one: both keep the captain's card.
  const start = isSlackAddress(server.runs) ? undefined : reach.connect?.(server);
  const answer = servers.ask(taskId, {
    ...server,
    reason,
    ...(start ? { signInNow: true } : {}),
  });
  if (answer.begin) start?.();
  if (answer.signingIn)
    return {
      // i18n-exempt: served to the crew
      text: `Asked: the app added ${server.name} and opened its sign-in page in the captain's browser; only their sign-in is left. Do not emit another card; you hear once, as mcp-server-ask-ended, when it connects or the sign-in ends.`,
    };
  return {
    // i18n-exempt: served to the crew
    text: `Asked: ${answer.joined ? "your ask joined" : "the app raised"} its card ${answer.card ?? ""} for the captain to add ${server.name} at ${server.runs} and sign in. Do not emit another card; you hear once, as mcp-server-ask-ended, when it connects or the captain declines.`,
    ...(answer.card ? { card: answer.card } : {}),
  };
}

/**
 * How one MCP addition tells the asks waiting on its address what came of
 * it (`servers.added`): connected however the server was added, and the
 * ways Settings' sign-in form ends without it only when it signed in.
 * Anything but an MCP server with an address tells nothing.
 */
export function serverAddReporter(
  servers: IntegrationsServiceOptions["servers"],
  addition: { kind: string; runs: unknown; signsIn: boolean },
) {
  const runs =
    servers && addition.kind === "mcp" && typeof addition.runs === "string"
      ? addition.runs
      : undefined;
  const tell = (outcome: McpAddOutcome) => servers?.added(outcome);
  const why = (error: unknown) => (error instanceof Error ? error.message : String(error));
  return {
    /** The sign-in never started, or its wait ended: cancelled or timed out when it was ended, failed otherwise. */
    ended(error: unknown, wait?: { ended: () => string | undefined; timedOut: () => boolean }) {
      if (!runs || !addition.signsIn) return;
      if (wait?.ended()) tell({ runs, state: wait.timedOut() ? "timed-out" : "cancelled" });
      else tell({ runs, state: "failed", why: why(error) });
    },
    /** The row the addition published, under its own name and actions. */
    connected(row: { name: string; actions: { name: string }[] } | undefined) {
      if (runs && row)
        tell({
          runs,
          state: "connected",
          name: row.name,
          actions: row.actions.map((action) => action.name),
        });
    },
  };
}
