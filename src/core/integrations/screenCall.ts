import type { IntegrationAllowance } from "@shared/writeAsk";
import type { IntegrationAskStore } from "./askStore";
import type { IntegrationActionSpec, IntegrationAnswer } from "./binding";
import {
  type CaptainDirection,
  type CaptainMessage,
  readableWords,
  screenCaptainWords,
  type WordsGround,
} from "./captainWords";
import {
  INSIDE_JOB_USE,
  type InsideJobInput,
  type InsideJobModels,
  jobYeses,
  type ScreenedCall,
  screenedRequest,
  screenInsideJob,
} from "./insideJob";
import { type IntegrationYeses, scopeOf } from "./yeses";

/**
 * The integrations service's side of a request inside a job (INF-7339 piece
 * 6, docs/integrations.md "Inside a job you allowed"): which crewmate calls
 * are screened, whether the yes a call was placed under still holds when the
 * answer comes, and the timeline line naming how it ended. The service
 * itself checks the connection and action again before it sends.
 */

/** What screening reads of the service. */
export type ScreenHost = {
  models: () => InsideJobModels;
  asks: IntegrationAskStore | undefined;
  yeses: IntegrationYeses;
};

/** What the captain typed on a task: the one source the words question reads. */
export type TaskWords = { messages: CaptainMessage[]; directions: CaptainDirection[] };

/** A call the captain's own words placed: the call as it ran and the words it rested on. */
export type WordsPlacedCall = { ground: WordsGround; input: unknown };

/** A call a model placed: the yes it was placed under and the request it makes. */
export type PlacedCall = { yes: IntegrationAllowance; request: InsideJobInput["request"] };

/**
 * Screen a crewmate's uncovered call: asked only with the use on, for a call
 * `keepAsk` would accept (it refuses one with no reason), an ordinary add or
 * change inside a project, on a connection and action the captain has not
 * turned down on this task. The answer counts only while the switch is on
 * and untouched since the screening began.
 */
export async function screenCall(
  host: ScreenHost,
  taskId: string,
  ref: string,
  name: string,
  spec: IntegrationActionSpec,
  input: unknown,
  reason: string | undefined,
): Promise<PlacedCall | undefined> {
  const models = host.models();
  if (!host.asks || !models.allowsUse(INSIDE_JOB_USE)) return undefined;
  if (typeof reason !== "string" || !reason.trim()) return undefined;
  if (declined(host.asks, taskId, ref, spec.name)) return undefined;
  const request = screenedRequest(scopeOf(spec, input), input as ScreenedCall);
  if (!request) return undefined;
  const yeses = jobYeses(host.yeses.taskYeses(taskId, ref, spec));
  if (yeses.length === 0) return undefined;
  const mark = models.switchMark();
  const yes = await screenInsideJob(models, taskId, name, spec.name, request, yeses);
  const now = host.models();
  if (!yes || !now.allowsUse(INSIDE_JOB_USE) || now.switchMark() !== mark) return undefined;
  return { yes, request };
}

/**
 * Whether the very yes a call was placed under is still held by the open
 * task under the action's current rule, with no Not now since: read again
 * once the model answered, as the captain's click reads its own ask.
 */
export function stillHeld(
  host: ScreenHost,
  taskId: string,
  ref: string,
  spec: IntegrationActionSpec,
  yes: IntegrationAllowance,
): boolean {
  if (declined(host.asks, taskId, ref, spec.name)) return false;
  return host.yeses
    .taskYeses(taskId, ref, spec)
    .some((kept) => kept.card === yes.card && kept.at === yes.at && kept.scope === yes.scope);
}

/** The captain said Not now to, or left unticked, an ask of this connection and action on the task. */
function declined(
  asks: IntegrationAskStore | undefined,
  taskId: string,
  ref: string,
  action: string,
): boolean {
  return (asks?.declines?.(taskId) ?? []).some(
    (decline) => decline.connection === ref && decline.action === action,
  );
}

/** The task's timeline line for a placed call: the request, the yes's card and lines, and how it ended. */
export function placedLine(
  placed: PlacedCall & { spec: { name: string }; view: { name: string } },
  answer: IntegrationAnswer,
  unknown: true | undefined,
): string {
  const { request, yes } = placed;
  const action = placed.spec.name;
  const name = placed.view.name;
  // i18n-exempt: a timeline line in the record's English, as the allowance's own line is
  const ended = unknown
    ? "it was sent once without a card and its outcome is unknown; it is not sent again."
    : answer.confirm
      ? `${name} stopped to ask first, so it waits for the captain's card.`
      : answer.refused
        ? "it was refused and nothing ran."
        : "it ran once without a card.";
  // i18n-exempt: a timeline line in the record's English, as the allowance's own line is
  return `A decision model placed ${action} on ${name} (${request.method} ${request.project} ${request.path}) inside the job the captain allowed on card ${yes.card} for ${yes.words}; ${ended}`;
}

/**
 * Whether the host lets the captain's words place this call at all, from
 * typed facts and whatever a model would say: never a forge's removal, a
 * change to a project's own path or a path outside one, and never an MCP
 * tool its server marked destructive. A connection and action the captain
 * turned down on this task, or left unticked, is never placed either.
 */
export function wordsMayPlace(
  asks: IntegrationAskStore | undefined,
  taskId: string,
  ref: string,
  spec: IntegrationActionSpec,
  input: unknown,
): boolean {
  if (spec.destructive) return false;
  if (declined(asks, taskId, ref, spec.name)) return false;
  const forge = scopeOf(spec, input).forge;
  return !forge || (forge.size === "changes" && !forge.removes);
}

/**
 * Screen a crewmate's uncovered call against the captain's own words on its
 * task, never reading the crewmate's reason. The answer counts only while
 * the switch is on and untouched since the screening began.
 */
export async function screenWords(
  host: ScreenHost,
  words: ((taskId: string) => TaskWords | undefined) | undefined,
  taskId: string,
  ref: string,
  name: string,
  spec: IntegrationActionSpec,
  input: unknown,
): Promise<WordsPlacedCall | undefined> {
  const models = host.models();
  if (!words || !host.asks || !models.allowsUse(INSIDE_JOB_USE)) return undefined;
  if (!wordsMayPlace(host.asks, taskId, ref, spec, input)) return undefined;
  const said = words(taskId);
  if (!said) return undefined;
  const read = readableWords(
    {
      service: name,
      action: spec.name,
      description: spec.description,
      readOnly: spec.effect === "reads",
      input,
    },
    said.messages,
    said.directions,
  );
  if (!read) return undefined;
  const mark = models.switchMark();
  const ground = await screenCaptainWords(models, taskId, read);
  const now = host.models();
  if (!ground || !now.allowsUse(INSIDE_JOB_USE) || now.switchMark() !== mark) return undefined;
  return { ground, input };
}

const QUOTE_MAX = 300;
const INPUT_QUOTE_MAX = 500;

function cut(text: string, max: number): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max)}...` : one;
}

/** The task's timeline line for a call the captain's words placed: the call, the words it ran on, quoted, and how it ended. */
export function wordsLine(
  placed: WordsPlacedCall & { spec: { name: string }; view: { name: string } },
  answer: IntegrationAnswer,
  unknown: true | undefined,
): string {
  const name = placed.view.name;
  const action = placed.spec.name;
  // i18n-exempt: a timeline line in the record's English, as the allowance's own line is
  const ended = unknown
    ? "it was sent once without a card and its outcome is unknown; it is not sent again."
    : answer.confirm
      ? `${name} stopped to ask first, so it waits for the captain's card.`
      : answer.refused
        ? "it was refused and nothing ran."
        : "it ran once without a card.";
  const input = cut(JSON.stringify(placed.input ?? {}), INPUT_QUOTE_MAX);
  const quote = cut(placed.ground.text, QUOTE_MAX);
  // i18n-exempt: a timeline line in the record's English, as the allowance's own line is
  const source =
    placed.ground.kind === "message"
      ? `the captain's message "${quote}"`
      : `the captain's standing direction d:${placed.ground.id} "${quote}"`;
  // i18n-exempt: a timeline line in the record's English, as the allowance's own line is
  return `A decision model placed ${action} on ${name} (${input}) on ${source}; ${ended}`;
}
