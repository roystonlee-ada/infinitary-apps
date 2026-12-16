import type { TaskRecord } from "../storage/taskRecords";
import {
  TROUBLE_AT,
  TroubleLedger,
  type TroubleSignal,
  troubleSignalWords,
  troubleVerdict,
} from "../routing/trouble";
import type { TaskIntake } from "./intake";
import type { TypedWake } from "./wakes";

export type TroubleHost = {
  tasks: { get(id: string): TaskRecord | undefined };
  hasOpenCaptainCard(taskId: string): boolean;
  commission: TaskIntake["commission"];
  wake(taskId: string, wake: TypedWake): void;
  warn(text: string): void;
};

/**
 * The host's own step-up (docs/routing.md, "Trouble signals"): it keeps each
 * attempt's typed trouble signals and, at `TROUBLE_AT`, opens the escalation
 * path itself with no captain turn. It reads no text; a signal is a fact the
 * host holds.
 */
export class TroubleEscalator {
  readonly ledger = new TroubleLedger();
  private readonly busy = new Set<string>();
  private readonly told = new Set<string>();

  constructor(private readonly host: TroubleHost) {}

  note(taskId: string, signal: TroubleSignal): void {
    this.ledger.note(taskId, signal);
    this.evaluate(taskId);
  }

  noteChecks(taskId: string, head: string, failing: readonly string[]): void {
    const signal = this.ledger.noteChecks(taskId, head, failing);
    if (signal) this.note(taskId, signal);
  }

  /** The tool call or wake that raised a signal finishes before the host acts on it. */
  private evaluate(taskId: string): void {
    queueMicrotask(() => {
      void this.step(taskId).catch((error: unknown) => {
        this.busy.delete(taskId);
        this.host.warn(
          `[trouble] ${taskId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    });
  }

  private async step(taskId: string): Promise<void> {
    if (this.busy.has(taskId)) return;
    const record = this.host.tasks.get(taskId);
    if (!record) return;
    const signals = this.ledger.signalsOf(taskId);
    const verdict = troubleVerdict(record, signals, this.host.hasOpenCaptainCard(taskId));
    if (verdict.kind === "ceiling") return this.atCeiling(record, signals);
    if (verdict.kind !== "escalate") return;
    this.busy.add(taskId);
    const handle = record.key || record.id;
    await this.host.commission({
      title: record.title,
      ...(record.shortTitle ? { shortTitle: record.shortTitle } : {}),
      intent: record.intent ?? { goal: record.goal || record.title, userWords: "" },
      shape: { escalate_from: handle },
      trouble: signals,
    });
    this.ledger.forget(taskId);
    this.busy.delete(taskId);
  }

  private atCeiling(record: TaskRecord, signals: readonly TroubleSignal[]): void {
    if (this.told.has(record.id)) return;
    this.told.add(record.id);
    this.host.wake(record.id, {
      once: `trouble-ceiling:${record.id}`,
      facts: {
        kind: "trouble-ceiling",
        task: { id: record.id, title: record.title },
        key: record.key || record.id,
        signals: troubleSignalWords(signals),
        count: signals.length,
        threshold: TROUBLE_AT,
      },
    });
  }
}
