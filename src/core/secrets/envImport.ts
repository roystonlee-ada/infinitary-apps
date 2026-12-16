import { randomUUID } from "node:crypto";
import {
  SECRET_IMPORT_WORDS,
  type SecretImportAnswer,
  type SecretImportInput,
} from "@shared/secretImport";
import { SECRETS_WORDS } from "@shared/secrets";
import { canonical, sha256 } from "./custody";
import type { ProtectedSecrets } from "./protected";
import { newReference } from "./references";

/**
 * Keeps the values ticked on the Import from a .env file sheet (docs/secrets.md,
 * "Importing from a .env file"), as Add secret keeps one: each goes straight
 * into the protected owner, a replacement only while it is still the exact
 * version and record the sheet showed. A name that is kept now under its place
 * but arrived as new is left alone, never given a second reference. One Use
 * history entry names the file and the references, never a value.
 */
export async function keepEnvImport(
  owner: ProtectedSecrets,
  input: SecretImportInput,
): Promise<SecretImportAnswer> {
  const failed = (words: string): SecretImportAnswer => ({
    imported: false,
    kept: 0,
    changed: [],
    words,
  });
  if (new Set(input.items.map((item) => item.name)).size !== input.items.length)
    return failed(SECRETS_WORDS.unavailable);
  if ((await owner.status().catch(() => "unavailable" as const)) !== "available")
    return failed(SECRETS_WORDS.unavailable);
  const place = input.place.trim();
  const entries = (await owner.metadata()).filter((entry) => entry.discoverable);
  const taken = [
    ...(await owner.metadata()).map((entry) => entry.ref),
    ...(owner.authority()?.rules.map((rule) => rule.secret) ?? []),
    ...owner.history().flatMap((item) => item.secrets),
  ];
  const changed: string[] = [];
  const planned: { name: string; ref: string; item: SecretImportInput["items"][number] }[] = [];
  for (const item of input.items) {
    const kept = entries.find(
      (entry) => entry.label === item.name && (entry.environment ?? "") === place,
    );
    if (item.replaces) {
      if (kept?.ref !== item.replaces.ref) {
        changed.push(item.name);
        continue;
      }
      planned.push({ name: item.name, ref: kept.ref, item });
      continue;
    }
    if (kept) {
      changed.push(item.name);
      continue;
    }
    const ref = newReference(item.name, taken);
    taken.push(ref);
    planned.push({ name: item.name, ref, item });
  }
  if (planned.length === 0) return { imported: true, kept: 0, changed };
  const request = randomUUID();
  const facts = { file: input.file, place, names: planned.map((one) => one.name) };
  try {
    await owner.journalBring({
      kind: "requested",
      request,
      intent: `env-import:${request}`,
      inputDigest: sha256(canonical(facts)),
      digest: sha256(canonical({ request, facts })),
      secrets: planned.map((one) => one.ref),
      program: input.file,
      reason: SECRET_IMPORT_WORDS.reason(),
      rule: "ask",
      brought: SECRET_IMPORT_WORDS.tool(),
    });
    await owner.journalBring({ kind: "consumed", request });
  } catch {
    return failed(SECRETS_WORDS.unavailable);
  }
  let kept = 0;
  for (const { name, ref, item } of planned) {
    const value = Buffer.from(item.value);
    try {
      const written = await owner
        .putSecret(ref, name, value, {
          discoverable: true,
          expectedVersion: item.replaces?.version ?? 0,
          expectedRevision: item.replaces?.revision ?? null,
          ...(place ? { environment: place } : {}),
        })
        .catch(() => undefined);
      if (written) kept += 1;
      else changed.push(name);
    } finally {
      value.fill(0);
    }
  }
  await owner
    .journalBring(
      kept > 0
        ? { kind: "completed", request, exitCode: 0 }
        : { kind: "ended", request, state: "invalidated" },
    )
    .catch(() => undefined);
  return { imported: true, kept, changed };
}
