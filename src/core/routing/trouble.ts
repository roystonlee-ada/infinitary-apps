import type { IntelligenceBucket } from "@shared/modelSlots";
import type { TaskRecord } from "../storage/taskRecords";
import { escalationFloor } from "./policy";

/**
 * The typed facts that count as trouble on one attempt (docs/routing.md,
 * "Trouble signals"). Each names a fact the host holds; none reads text.
 * Provider turn failures, a crewmate's own blocked report and stall nudges
 * are deliberately not signals.
 */
export const TROUBLE_SIGNALS = ["correction", "repetition", "checks"] as const;
export type TroubleSignal = (typeof TROUBLE_SIGNALS)[number];

/** Signals an attempt shows before the host opens the escalation path. */
export const TROUBLE_AT = 2;

/** The tier the host alone may reach; premium stays the captain's click. */
export const TROUBLE_CEILING: IntelligenceBucket = "high";

const RANK: Record<IntelligenceBucket, number> = { low: 0, medium: 1, high: 2, premium: 3 };

/** Served to the crewmate's brief and the first mate's wake; the catalog words the timeline. */
// i18n-exempt: served to a model (the brief and the wake); the feed line is catalogued
export const TROUBLE_SIGNAL_WORDS: Record<TroubleSignal, string> = {
  correction: "a correction the first mate relayed",
  repetition: "a repeated tool result",
  checks: "the same check failing on two pushed versions",
};

export function troubleSignalWords(signals: readonly TroubleSignal[]): string {
  return signals.map((signal) => TROUBLE_SIGNAL_WORDS[signal]).join("; ");
}

export type TroubleVerdict =
  | { kind: "below" }
  | {
      kind: "skip";
      why: "not-crew-work" | "closed" | "never-ran" | "named-model" | "review" | "captain-card";
    }
  | { kind: "ceiling" }
  | { kind: "escalate"; tier: IntelligenceBucket };

/**
 * What the host does with an attempt's signals. Pure: the record, the
 * signals and whether a captain card is open are the whole input.
 * `escalationFloor` owns the per-lineage bound, which counts the captain's
 * own escalations too, and the one-rung step; the ceiling is read here.
 */
export function troubleVerdict(
  record: Pick<
    TaskRecord,
    "kind" | "status" | "startedAt" | "outcome" | "difficulty" | "shape"
  >,
  signals: readonly TroubleSignal[],
  openCaptainCard: boolean,
  ceiling: IntelligenceBucket = TROUBLE_CEILING,
): TroubleVerdict {
  if (signals.length < TROUBLE_AT) return { kind: "below" };
  if (record.kind !== "work") return { kind: "skip", why: "not-crew-work" };
  if (record.status === "done" || record.status === "dropped")
    return { kind: "skip", why: "closed" };
  if (!record.startedAt && !record.outcome) return { kind: "skip", why: "never-ran" };
  if (record.shape?.kind === "review")
    return { kind: "skip", why: "review" };
  if (record.shape?.override_model_id) return { kind: "skip", why: "named-model" };
  if (openCaptainCard) return { kind: "skip", why: "captain-card" };
  const floor = escalationFloor(
    record.difficulty ?? "medium",
    (record.shape?.escalation?.attempt ?? 0) + 1,
  );
  if ("refused" in floor || (RANK[floor.floor] ?? 0) > (RANK[ceiling] ?? 0)) return { kind: "ceiling" };
  return { kind: "escalate", tier: floor.floor };
}

/**
 * The signals each attempt has shown, in order. An attempt is a task, so a
 * fresh attempt starts at zero; the ledger lives in memory and a restart
 * starts every open attempt over, which can only delay a step-up.
 */
export class TroubleLedger {
  private readonly signals = new Map<string, TroubleSignal[]>();
  private readonly reds = new Map<string, { head: string; checks: ReadonlySet<string> }>();

  note(taskId: string, signal: TroubleSignal): TroubleSignal[] {
    const next = [...(this.signals.get(taskId) ?? []), signal];
    this.signals.set(taskId, next);
    return next;
  }

  signalsOf(taskId: string): TroubleSignal[] {
    return [...(this.signals.get(taskId) ?? [])];
  }

  /**
   * One finished reading of a change's checks. The same failing check on a
   * second, different pushed version, with no green reading between, is a
   * signal; a reading with no failing check ends the run.
   */
  noteChecks(taskId: string, head: string, failing: readonly string[]): TroubleSignal | undefined {
    if (failing.length === 0) {
      this.reds.delete(taskId);
      return undefined;
    }
    const before = this.reds.get(taskId);
    if (before?.head === head) return undefined;
    this.reds.set(taskId, { head, checks: new Set(failing) });
    if (before && failing.some((name) => before.checks.has(name))) return "checks";
    return undefined;
  }

  forget(taskId: string): void {
    this.signals.delete(taskId);
    this.reds.delete(taskId);
  }
}
