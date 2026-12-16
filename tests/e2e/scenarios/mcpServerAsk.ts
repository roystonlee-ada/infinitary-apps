import { INTEGRATIONS_COMMAND } from "../../../src/core/integrations";
import { SERVER_ASK_ENDED_LEAD } from "../../../src/core/orchestrator/deliveryWakes";
import { browserShellMessages } from "../browserScript";
import type { Scenario, ScenarioAnswer } from "../mockProvider";
import { calledTool, providerMessages, sinceLastUser } from "../providerRequest";

/**
 * A crewmate asks the captain for an MCP server (docs/integrations.md,
 * "Asking for a server"; `integration-server-ask.spec.ts`): a brief carrying
 * this marker runs the integrations command's `add` for the stand-in at
 * `url`, reports that it waits on the app's card, and once its ask ended
 * reports the wake's words, so the journey reads what the crewmate heard.
 */
export const SERVER_ASK_MARKER = "summarise the harbour meeting notes";
export const SERVER_ASK_NAME = "Harbour notes";
export const SERVER_ASK_REASON = "The harbour meeting notes the brief names live on this server.";
/** What the crewmate's report starts with once it heard how its ask ended. */
export const SERVER_ASK_HEARD = "Heard back:";

export function mcpServerAsk(url: string): Scenario {
  const command = `${INTEGRATIONS_COMMAND} add '${SERVER_ASK_NAME}' ${url} --reason '${SERVER_ASK_REASON}'`;
  const waiting = (card: string): ScenarioAnswer => ({
    calls: [
      {
        name: "report",
        args: {
          text: "The app asked the captain to add the server.",
          summary: "The app asked the captain to add the server.",
          waiting_on_captain: { reason: "Add the harbour notes server", card_id: card },
        },
      },
    ],
  });
  return () =>
    ({ body, isFirstmate, wantsStream }) => {
      if (isFirstmate || !wantsStream || !body.includes(SERVER_ASK_MARKER)) return undefined;
      const current = sinceLastUser(body);
      if (calledTool(current.tail, "report")) return { text: "Waiting for the captain." };
      const ended = current.user.split("\n").find((line) => line.includes(SERVER_ASK_ENDED_LEAD));
      if (ended)
        return {
          calls: [
            {
              name: "report",
              args: { text: `${SERVER_ASK_HEARD} ${ended}`, summary: SERVER_ASK_HEARD },
            },
          ],
        };
      if (!calledTool(body, "bash")) return { calls: [{ name: "bash", args: { command } }] };
      // The shell can answer before the app does: read its kept answer with the
      // bare command, as the Notes scenarios do (INF-3046).
      const shell = browserShellMessages(providerMessages(body));
      if (shell.pending) return { text: "The integrations command is still running." };
      const answer = shell.readings.findLast((message) => message.role === "tool")?.text ?? "";
      if (/^running: /m.test(answer) || /^code: BUSY$/m.test(answer))
        return { calls: [{ name: "bash", args: { command: INTEGRATIONS_COMMAND } }] };
      const card = /\b(mcp-server-ask-sa[a-f0-9]{12})\b/.exec(answer)?.[1];
      if (card) return waiting(card);
      return { calls: [{ name: "report", args: { text: `The ask answered: ${answer}` } }] };
    };
}
