import type { IntegrationView } from "@shared/integrations";
import type { IntegrationActionSpec, IntegrationCaller } from "./binding";
import type { IntegrationRow as Row } from "./connectionNames";
import {
  type PlacedCall,
  screenCall,
  screenWords,
  stillHeld,
  type WordsPlacedCall,
  wordsMayPlace,
} from "./screenCall";
import type { IntegrationsServiceOptions } from "./serviceTypes";
import { actionSignature } from "./yeses";

/** What the service lends to place a call by a model's answer: its rows and the checks the captain's click would make. */
export type Placing = {
  jobs: IntegrationsServiceOptions["jobs"];
  asks: IntegrationsServiceOptions["asks"];
  yeses: Parameters<typeof screenCall>[0]["yeses"];
  rows: () => Row[];
  viewOf: (row: Row) => IntegrationView;
  isReader: (caller: IntegrationCaller) => boolean;
  fileRefusal: (
    caller: IntegrationCaller,
    name: string,
    spec: IntegrationActionSpec,
  ) => string | undefined;
};

type Held<T> = T & { row: Row; view: IntegrationView; spec: IntegrationActionSpec };

/** What the captain's click would check, once more after a model's answer: the row, its action and the input still fit and nothing refuses. */
async function stillPlaced<T extends object>(
  at: Placing,
  taskId: string,
  row: Row,
  spec: IntegrationActionSpec,
  input: unknown,
  placed: T | undefined,
  held: (ref: string, spec: IntegrationActionSpec) => boolean,
): Promise<Held<T> | undefined> {
  const now = at.rows().find((entry) => entry.connection.id === row.connection.id);
  if (!placed || !now || now.ref !== row.ref || now.settings.paused) return undefined;
  const nowSpec = now.connection.actions.find((entry) => entry.name === spec.name);
  if (!nowSpec || now.settings.off?.includes(nowSpec.name) || nowSpec.unavailable) return undefined;
  if (actionSignature(nowSpec) !== actionSignature(spec)) return undefined;
  const view = at.viewOf(now);
  const caller: IntegrationCaller = { kind: "task", taskId };
  const fits = nowSpec.input.safeParse(input).success && !at.isReader(caller);
  if (!fits || at.fileRefusal(caller, view.name, nowSpec)) return undefined;
  return held(now.ref, nowSpec) ? { ...placed, row: now, view, spec: nowSpec } : undefined;
}

/** A crewmate's call a decision model placed inside a job (`screenCall`), once what the captain's click would check holds again. */
export async function placeInside(
  at: Placing,
  taskId: string,
  row: Row,
  name: string,
  spec: IntegrationActionSpec,
  input: unknown,
  reason: string | undefined,
): Promise<Held<PlacedCall> | undefined> {
  if (!at.jobs) return undefined;
  const host = { models: at.jobs.models, asks: at.asks, yeses: at.yeses };
  const placed = await screenCall(host, taskId, row.ref, name, spec, input, reason);
  return stillPlaced(at, taskId, row, spec, input, placed, (ref, now) =>
    placed ? stillHeld(host, taskId, ref, now, placed.yes) : false,
  );
}

/** A crewmate's call the captain's own words on its task placed (`screenWords`); no yes is kept, so the next call is screened on its own. */
export async function placeByWords(
  at: Placing,
  taskId: string,
  row: Row,
  name: string,
  spec: IntegrationActionSpec,
  input: unknown,
): Promise<Held<WordsPlacedCall> | undefined> {
  const jobs = at.jobs;
  if (!jobs?.words) return undefined;
  const host = { models: jobs.models, asks: at.asks, yeses: at.yeses };
  const placed = await screenWords(host, jobs.words, taskId, row.ref, name, spec, input);
  return stillPlaced(at, taskId, row, spec, input, placed, (ref, now) =>
    wordsMayPlace(at.asks, taskId, ref, now, input),
  );
}
