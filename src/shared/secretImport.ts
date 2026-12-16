import { z } from "zod";
import * as m from "./i18n/messages.generated";

/**
 * Importing secrets from a .env file (docs/secrets.md, "Importing from a .env
 * file"): the shapes the window, the main process of its computer and the
 * first mate's computer share. The window's own shapes hold names and facts,
 * never a path it chose or a value: the main process opens the file, parses
 * it and holds the values, and only the ticked ones cross, inside one request
 * from that process to the first mate's computer (`secretImportInputSchema`).
 */

/** The largest .env file the main process reads. */
export const SECRET_IMPORT_FILE_MAX_BYTES = 8 * 1024 * 1024;

/** The largest value one name may carry, the same bound a bring keeps (`BRING_VALUE_MAX_BYTES`). */
export const SECRET_IMPORT_VALUE_MAX_BYTES = 1024 * 1024;

export const SECRET_IMPORT_NAMES_MAX = 1000;

const nameSchema = z.string().min(1).max(256);

/** What the file itself says about a name; whether Secrets keeps it already depends on the place. */
export const secretImportFactSchema = z.enum([
  "ok",
  "empty",
  "too-large",
  "not-text",
  /** A dotenvx `encrypted:` value: kept as it is, it would be useless. */
  "encrypted",
]);
export type SecretImportFact = z.infer<typeof secretImportFactSchema>;

/** The answer to the window's press of Import from a .env file: only the path, names and facts. */
export const secretImportPickSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("cancelled") }),
  z.strictObject({
    kind: z.literal("refused"),
    why: z.enum(["too-large", "unreadable", "no-names"]),
  }),
  z.strictObject({
    kind: z.literal("picked"),
    /** The one-time import id the window's Import or Cancel names. */
    id: z.uuid(),
    path: z.string().min(1).max(4096),
    names: z
      .array(z.strictObject({ name: nameSchema, fact: secretImportFactSchema }))
      .min(1)
      .max(SECRET_IMPORT_NAMES_MAX),
  }),
]);
export type SecretImportPick = z.infer<typeof secretImportPickSchema>;

/** A kept secret a ticked name replaces: the exact record the sheet showed. */
const replacesSchema = z.strictObject({
  ref: z.string().min(1).max(256),
  version: z.number().int().positive(),
  revision: z.string().regex(/^[0-9a-f]{64}$/),
});

/** The window's Import: the import id, the place and each ticked name, never a value. */
export const secretImportKeepInputSchema = z.strictObject({
  id: z.uuid(),
  place: z.string().trim().max(200),
  picks: z
    .array(z.strictObject({ name: nameSchema, replaces: replacesSchema.optional() }))
    .min(1)
    .max(SECRET_IMPORT_NAMES_MAX),
});
export type SecretImportKeepInput = z.infer<typeof secretImportKeepInputSchema>;

/**
 * The one request that carries the ticked values to the first mate's
 * computer (`inf:secrets:import`), sent by the main process of the computer
 * whose window pressed Import, as Add secret sends its value from there.
 */
export const secretImportInputSchema = z.strictObject({
  /** The file as the computer that read it knows it; named in Use history. */
  file: z.string().min(1).max(4096),
  place: z.string().trim().max(200),
  items: z
    .array(
      z.strictObject({
        name: nameSchema,
        value: z.string().min(1).max(SECRET_IMPORT_VALUE_MAX_BYTES),
        replaces: replacesSchema.optional(),
      }),
    )
    .min(1)
    .max(SECRET_IMPORT_NAMES_MAX),
});
export type SecretImportInput = z.infer<typeof secretImportInputSchema>;

/** What an Import kept, and the host's words when it could not finish; never a value. */
export const secretImportAnswerSchema = z.strictObject({
  imported: z.boolean(),
  kept: z.number().int().nonnegative(),
  /** Names left as they were because what they replace changed since the sheet showed it. */
  changed: z.array(nameSchema),
  words: z.string().optional(),
});
export type SecretImportAnswer = z.infer<typeof secretImportAnswerSchema>;

export const SECRET_IMPORT_WORDS = {
  /** The journal's word for where the secrets came from, shown after "Brought from". */
  tool: () => m.secretsImportTool(),
  /** The journal's reason. */
  reason: () => m.secretsImportReason(),
  gone: () => m.secretsImportGone(),
  refused: {
    "too-large": () => m.secretsImportRefusedTooLarge(),
    unreadable: () => m.secretsImportRefusedUnreadable(),
    "no-names": () => m.secretsImportRefusedNoNames(),
  },
  cannot: {
    encrypted: () => m.secretsImportCannotEncrypted(),
  },
} as const;
