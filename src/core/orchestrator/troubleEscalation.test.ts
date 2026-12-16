import { describe, expect, it, vi } from "vitest";
import type { TaskRecord } from "../storage/taskRecords";
import { TroubleEscalator, type TroubleHost } from "./troubleEscalation";

const record = {
  id: "t1",
  key: "FM-1",
  kind: "work",
  title: "Fix the meter",
  goal: "Fix the meter",
  status: "running",
  startedAt: 1,
  difficulty: "medium",
  shape: { kind: "fix", kind_source: "none" },
} as unknown as TaskRecord;

function host(patch: Partial<TaskRecord> = {}, card = false) {
  const commission = vi.fn(async () => ({ taskId: "t2", crewmate: "starting" }));
  const wake = vi.fn();
  const base: TroubleHost = {
    tasks: { get: () => ({ ...record, ...patch }) },
    hasOpenCaptainCard: () => card,
    commission: commission as unknown as TroubleHost["commission"],
    wake,
    warn: vi.fn(),
  };
  return { escalator: new TroubleEscalator(base), commission, wake };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("the host's step-up (intent: INA-13, the host escalates itself at 2 signals)", () => {
  it("opens the escalation path with the signals at the second one, and not at the first", async () => {
    const { escalator, commission } = host();
    escalator.note("t1", "correction");
    await settle();
    expect(commission).not.toHaveBeenCalled();
    escalator.note("t1", "repetition");
    await settle();
    expect(commission).toHaveBeenCalledTimes(1);
    expect(commission).toHaveBeenCalledWith(
      expect.objectContaining({
        shape: { escalate_from: "FM-1" },
        trouble: ["correction", "repetition"],
      }),
    );
  });

  it("wakes the first mate once at the ceiling and steps nothing up", async () => {
    const { escalator, commission, wake } = host({ difficulty: "high" });
    for (const signal of ["correction", "repetition", "checks"] as const)
      escalator.note("t1", signal);
    await settle();
    expect(commission).not.toHaveBeenCalled();
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it("leaves a task with an open captain card alone, with no wake", async () => {
    const { escalator, commission, wake } = host({}, true);
    escalator.note("t1", "correction");
    escalator.note("t1", "repetition");
    await settle();
    expect(commission).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();
  });

  it("reads the same check failing on two pushed versions as a signal", async () => {
    const { escalator, commission } = host();
    escalator.note("t1", "correction");
    escalator.noteChecks("t1", "h1", ["unit"]);
    escalator.noteChecks("t1", "h2", ["unit"]);
    await settle();
    expect(commission).toHaveBeenCalledTimes(1);
  });
});
