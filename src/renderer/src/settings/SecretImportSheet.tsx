import * as m from "@shared/i18n/messages.generated";
import {
  SECRET_IMPORT_WORDS,
  type SecretImportFact,
  type SecretImportKeepInput,
  type SecretImportPick,
} from "@shared/secretImport";
import { SECRETS_WORDS, type SecretsView } from "@shared/secrets";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../design";

type Picked = Extract<SecretImportPick, { kind: "picked" }>;
type Entry = SecretsView["entries"][number];

const CANNOT: Record<Exclude<SecretImportFact, "ok">, () => string> = {
  empty: m.secretsBringCannotEmpty,
  "too-large": m.secretsBringCannotTooLarge,
  "not-text": m.secretsBringCannotNotText,
  encrypted: SECRET_IMPORT_WORDS.cannot.encrypted,
};

/** The label of the project whose folder holds the file; none when it is outside every project. */
export function defaultPlace(
  path: string,
  projects: readonly { name: string; path: string }[],
): string {
  const inside = projects
    .filter((project) => project.path && path.startsWith(`${project.path.replace(/[\\/]+$/, "")}/`))
    .sort((a, b) => b.path.length - a.path.length);
  return inside[0]?.name ?? "";
}

/**
 * The sheet Import from a .env file opens (docs/secrets.md, "Importing from a
 * .env file"): the path, a place and one tick row per name the file holds.
 * It holds names and facts only; the values wait in the main process under
 * the import id, and Import names the ticked rows and nothing else.
 */
export function SecretImportSheet({
  picked,
  entries,
  projects,
  onDone,
  onCancel,
}: {
  picked: Picked;
  entries: readonly Entry[];
  projects: readonly { name: string; path: string }[];
  onDone: (kept: number, changed: readonly string[], words: string | undefined) => void;
  onCancel: () => void;
}) {
  const [place, setPlace] = useState(() => defaultPlace(picked.path, projects));
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("select")?.focus();
  }, []);
  const places = useMemo(
    () => [...new Set(projects.map((project) => project.name).concat(place ? [place] : []))],
    [projects, place],
  );
  const rows = picked.names.map(({ name, fact }) => {
    const kept = entries.find(
      (entry) => entry.label === name && (entry.environment ?? "") === place,
    );
    const usable = fact === "ok";
    return { name, fact, kept, ticked: usable && (chosen.get(name) ?? !kept) };
  });
  const count = rows.filter((row) => row.ticked).length;
  const keep = async () => {
    if (busy || count === 0) return;
    setBusy(true);
    const input: SecretImportKeepInput = {
      id: picked.id,
      place,
      picks: rows
        .filter((row) => row.ticked)
        .map((row) => ({
          name: row.name,
          ...(row.kept?.revision
            ? {
                replaces: {
                  ref: row.kept.ref,
                  version: row.kept.version,
                  revision: row.kept.revision,
                },
              }
            : {}),
        })),
    };
    try {
      const answer = await window.infinitary.secrets.importKeep(input);
      onDone(answer.kept, answer.changed, answer.imported ? undefined : answer.words);
    } catch {
      onDone(0, [], SECRETS_WORDS.unavailable);
    }
  };
  return (
    <form
      ref={form}
      className="fm-secrets-form"
      aria-label={m.settingsSecretsImport()}
      onSubmit={(event) => {
        event.preventDefault();
        void keep();
      }}
    >
      <h3>{m.settingsSecretsImport()}</h3>
      <p className="fm-secrets-muted">
        {m.settingsSecretsImportFile()}: <span className="fm-secrets-mono">{picked.path}</span>
      </p>
      <label>
        {m.settingsSecretsImportPlace()}
        <select
          className="fm-secrets-select"
          value={place}
          disabled={busy}
          onChange={(event) => setPlace(event.target.value)}
        >
          <option value="">{m.settingsSecretsImportEverywhere()}</option>
          {places.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <p className="fm-secrets-muted">{m.settingsSecretsImportPlaceNote()}</p>
      <fieldset className="fm-secrets-picks">
        <legend>{m.settingsSecretsImportPicks()}</legend>
        {rows.map((row) => (
          <label key={row.name} className="fm-secrets-pick">
            <input
              type="checkbox"
              data-secret-import-row={row.name}
              checked={row.ticked}
              disabled={busy || row.fact !== "ok"}
              onChange={(event) => setChosen(new Map(chosen).set(row.name, event.target.checked))}
            />
            <span>
              <span className="fm-secrets-mono">{row.name}</span>
              {row.fact !== "ok" ? (
                <span className="fm-secrets-muted fm-secrets-pick-note">{CANNOT[row.fact]()}</span>
              ) : row.kept ? (
                <span className="fm-secrets-muted fm-secrets-pick-note">
                  {m.secretsBringReplaces({ version: String(row.kept.version) })}
                </span>
              ) : null}
            </span>
          </label>
        ))}
      </fieldset>
      <p className="fm-secrets-muted">{m.settingsSecretsImportNote()}</p>
      <div className="fm-secrets-actions">
        <Button
          type="submit"
          off={count === 0}
          pending={busy}
          pendingLabel={m.settingsSecretsImporting()}
        >
          {m.settingsSecretsImportKeep()}
        </Button>
        <Button type="button" variant="ghost" off={busy} onClick={onCancel}>
          {m.settingsSecretsCancel()}
        </Button>
      </div>
    </form>
  );
}
