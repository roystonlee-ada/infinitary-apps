import type { CrewLine } from "@shared/crewTranscript";
import type { KnowledgeDirectionRow } from "@shared/knowledge";
import type { TaskWords } from "./screenCall";

/**
 * What the captain typed on a task, for the words question
 * (`captainWords.ts`): the messages attached to the task and each line he
 * sent the crewmate, and the standing directions he spoke himself. Never
 * `intent.userWords`, which the first mate writes, nor a message tied to the
 * task without being its work, refused by it or taken back. Messages come
 * oldest first by when he typed them, a repeated message counting at its
 * latest time, so the last one is his current message.
 */

/** The parts of a task's `ask` event this reads. */
export type AskEventFacts = {
  at: number;
  text: string;
  askId: string | undefined;
  tie: boolean;
  refused: boolean;
};

export function taskWordsOf(input: {
  asks: readonly AskEventFacts[];
  /** Whether the captain took the message back (`AskRecord.takenBackAt`). */
  takenBack: (askId: string) => boolean;
  lines: readonly CrewLine[];
  directions: readonly Pick<KnowledgeDirectionRow, "id" | "origin" | "heard" | "text">[];
}): TaskWords {
  const typed: { at: number; text: string }[] = [];
  const keep = (at: number, text: string) => {
    const words = text.trim();
    if (words !== "") typed.push({ at, text: words });
  };
  for (const ask of input.asks) {
    if (ask.tie || ask.refused) continue;
    if (ask.askId && input.takenBack(ask.askId)) continue;
    keep(ask.at, ask.text);
  }
  for (const line of input.lines)
    if (line.kind === "sent" && line.from === "captain") keep(line.at, line.text);
  typed.sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  const texts: string[] = [];
  for (const one of typed.reverse()) {
    if (seen.has(one.text)) continue;
    seen.add(one.text);
    texts.push(one.text);
  }
  texts.reverse();
  return {
    messages: texts.map((text, index) => ({ id: String(index + 1), text })),
    directions: input.directions
      .filter((row) => row.origin === "captain-turn" && row.heard)
      .map((row) => ({ id: row.id, text: row.text })),
  };
}
