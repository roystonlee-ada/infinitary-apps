# Trouble step-up

The captain asked whether recent work after the model delegation rules changed had become less likely to finish, and how to adapt model level without over-optimizing cost; the plan card (INA-13) chose that the host steps a task up itself, up to the high level, on trouble signals.

- `steer_crewmate` gains an optional `corrective` boolean. Its one home is that parameter's description: set it true when the message relays the captain's correction of the task's work or is the first mate's own correction.
- A new wake, `trouble-ceiling`, goes to the first mate once per task when two trouble signals arrive and no stronger model is open without the captain: the lineage used its step-ups, or the next level is premium. Its one home is `turnWakes.ts`.
- The escalation brief a stepped-up crewmate reads lists the signals instead of saying the captain rejected the attempt.

The first mate is told nothing about when the host steps a task up; it only marks corrections. The fixed context grows by the parameter's one sentence.
