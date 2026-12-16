import { describe, expect, it } from "vitest";
import { TROUBLE_AT, TroubleLedger, type TroubleSignal, troubleVerdict } from "./trouble";

type Attempt = Parameters<typeof troubleVerdict>[0];

const shape = { kind: "implement", kind_source: "none" } as const;

const running: Attempt = {
  kind: "work",
  status: "active",
  startedAt: 1,
  outcome: null,
  difficulty: "medium",
  shape,
};

const twice: TroubleSignal[] = ["correction", "repetition"];

describe("the trouble count (intent: INA-13, three typed signals per attempt)", () => {
  it("keeps each attempt's signals apart and in order", () => {
    const ledger = new TroubleLedger();
    ledger.note("a", "correction");
    ledger.note("b", "repetition");
    ledger.note("a", "checks");
    expect(ledger.signalsOf("a")).toEqual(["correction", "checks"]);
    expect(ledger.signalsOf("b")).toEqual(["repetition"]);
  });

  it("counts the same check failing on a second, different pushed version", () => {
    const ledger = new TroubleLedger();
    expect(ledger.noteChecks("a", "h1", ["unit"])).toBeUndefined();
    expect(ledger.noteChecks("a", "h2", ["unit", "lint"])).toBe("checks");
  });

  it("does not count a different check, the same version read twice, or a green reading between", () => {
    const ledger = new TroubleLedger();
    ledger.noteChecks("a", "h1", ["unit"]);
    expect(ledger.noteChecks("a", "h1", ["unit"])).toBeUndefined();
    expect(ledger.noteChecks("a", "h2", ["lint"])).toBeUndefined();
    ledger.noteChecks("a", "h3", []);
    expect(ledger.noteChecks("a", "h4", ["lint"])).toBeUndefined();
  });
});

describe("the step-up verdict (intent: INA-13, at 2 signals, bounded, never premium on its own)", () => {
  it("waits below the threshold and steps up one level at it", () => {
    expect(TROUBLE_AT).toBe(2);
    expect(troubleVerdict(running, ["correction"], false)).toEqual({ kind: "below" });
    expect(troubleVerdict(running, twice, false)).toEqual({ kind: "escalate", tier: "high" });
  });

  it("counts the captain's own escalations against the lineage's two", () => {
    const second: Attempt = {
      ...running,
      difficulty: "medium",
      shape: { ...shape, escalation: { from: "FM-1", attempt: 1, floor: "medium" } },
    };
    expect(troubleVerdict(second, twice, false)).toEqual({ kind: "escalate", tier: "high" });
    const spent: Attempt = {
      ...second,
      shape: { ...second.shape!, escalation: { from: "FM-1", attempt: 2, floor: "high" } },
    };
    expect(troubleVerdict(spent, twice, false)).toEqual({ kind: "ceiling" });
  });

  it("stops at high: premium stays the captain's click", () => {
    expect(troubleVerdict({ ...running, difficulty: "high" }, twice, false)).toEqual({
      kind: "ceiling",
    });
    expect(troubleVerdict({ ...running, difficulty: "high" }, twice, false, "premium")).toEqual({
      kind: "escalate",
      tier: "premium",
    });
  });

  it.each<[string, Partial<Attempt>, boolean, string]>([
    ["a named model", { shape: { ...shape, override_model_id: "x/y" } }, false, "named-model"],
    ["a review", { shape: { kind: "review", kind_source: "none" } }, false, "review"],
    ["an open captain card", {}, true, "captain-card"],
    ["a closed task", { status: "done" }, false, "closed"],
    ["a task that never ran", { startedAt: undefined }, false, "never-ran"],
    [
      "work that is not a crewmate's",
      { kind: "planning" as Attempt["kind"] },
      false,
      "not-crew-work",
    ],
  ])("skips %s", (_name, patch, card, why) => {
    expect(troubleVerdict({ ...running, ...patch }, twice, card)).toEqual({ kind: "skip", why });
  });
});
