import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { monthToDateSpend } from "../ipc/cost";
import { listModels, type ModelOption, type ModelProvider } from "../ipc/models";
import { deleteSecret, hasSecret, setSecret, type SecretName } from "../ipc/secrets";
import { getSettings, updateSetting, type AppSettings, type Theme } from "../ipc/settings";
import { en } from "../strings/en";
import { setThemePreference } from "../theme/theme";
import { formatUsd } from "./cost";

const t = en.settings;

const SECRETS: readonly { name: SecretName; label: string }[] = (["anthropic", "youtube", "imagegen"] as const).map(
  (name) => ({ name, label: t.secrets[name] }),
);

type SettingKey = keyof AppSettings;

interface Field {
  key: SettingKey;
  control: "text" | "number" | "checkbox" | "select" | "model";
  /** For a select: each value with its label. */
  options?: readonly (readonly [string, string])[];
  /** For a model: whose models the picker offers. */
  provider?: ModelProvider;
}

/** A provider's models: still loading, its key is not stored (null), a failure, or the list. */
type ModelList =
  | { state: "loading" }
  | { state: "no-key" }
  | { state: "failed"; cause: string }
  | { state: "ready"; models: ModelOption[] };

type ModelLists = Record<ModelProvider, ModelList>;

type SectionId = keyof typeof t.sections;

// A field's label is en.settings.fields[key]; a section's title is en.settings.sections[id].
const SECTIONS: readonly { id: SectionId; fields: readonly Field[] }[] = [
  {
    id: "models",
    fields: [
      { key: "models.planner", control: "model", provider: "anthropic" },
      { key: "models.writer", control: "model", provider: "anthropic" },
      { key: "models.grader", control: "model", provider: "anthropic" },
    ],
  },
  {
    id: "cost",
    fields: [
      { key: "cost.confirmAboveUsd", control: "number" },
      { key: "cost.monthlyWarnUsd", control: "number" },
    ],
  },
  {
    id: "media",
    fields: [
      { key: "media.videoEnabled", control: "checkbox" },
      { key: "media.imageModel", control: "model", provider: "imagegen" },
    ],
  },
  {
    id: "narration",
    fields: [
      { key: "tts.voice", control: "text" },
      { key: "tts.autoNarrate", control: "checkbox" },
    ],
  },
  {
    id: "theme",
    fields: [
      {
        key: "ui.theme",
        control: "select",
        options: (["system", "light", "dark"] as const).map((theme) => [theme, t.themes[theme]] as const),
      },
    ],
  },
];

/** One key: whether it is stored, and a way to replace or remove it. Its value is never read back. */
function SecretRow({ name, label, onChanged }: { name: SecretName; label: string; onChanged: () => void }) {
  // null until the keyring has answered, so "Not set" never flashes up for a stored key.
  const [isSet, setIsSet] = useState<boolean | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = `${name}-key`;

  useEffect(() => {
    hasSecret(name).then(setIsSet, (reason: unknown) => {
      setError(t.keyCheckFailed(String(reason)));
    });
  }, [name]);

  async function change(action: () => Promise<void>, failure: (cause: string) => string) {
    setError(null);
    try {
      await action();
      setValue("");
      setIsSet(await hasSecret(name));
      onChanged();
    } catch (reason) {
      setError(failure(String(reason)));
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void change(() => setSecret(name, value), t.keySaveFailed);
  }

  return (
    <form aria-label={label} onSubmit={handleSubmit}>
      {isSet !== null && (
        <>
          <label htmlFor={id}>{label}</label> <span>{isSet ? t.keySet : t.keyNotSet}</span>{" "}
          <input
            id={id}
            type="password"
            autoComplete="off"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          />
          <button type="submit">{isSet ? t.replaceKey : t.saveKey}</button>
          {isSet && (
            <button
              type="button"
              onClick={() => {
                void change(() => deleteSecret(name), t.keyRemoveFailed);
              }}
            >
              {t.removeKey}
            </button>
          )}
        </>
      )}
      {error !== null && <p role="alert">{error}</p>}
    </form>
  );
}

/** What has been spent so far this month; read-only. */
function MonthSpend() {
  const [spend, setSpend] = useState<number>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    monthToDateSpend().then(setSpend, (reason: unknown) => {
      setError(t.spendFailed(String(reason)));
    });
  }, []);

  return (
    <>
      {spend !== undefined && <p>{t.thisMonth(formatUsd(spend))}</p>}
      {error !== null && <p role="alert">{error}</p>}
    </>
  );
}

/** What a control holds: text, or a checkbox's state. */
type Draft = Partial<Record<SettingKey, string | boolean>>;

function toDraft(fields: readonly Field[], settings: AppSettings): Draft {
  return Object.fromEntries(
    fields.map(({ key }) => {
      const value = settings[key];
      return [key, typeof value === "boolean" ? value : String(value)];
    }),
  );
}

/** One group of settings, saved together: only the changed keys are written. */
function SettingsSection(props: {
  id: SectionId;
  fields: readonly Field[];
  settings: AppSettings;
  models: ModelLists;
  children?: ReactNode;
}) {
  const { id, fields, settings, models, children } = props;
  const [saved, setSaved] = useState(() => toDraft(fields, settings));
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const headingId = `settings-${id}`;

  async function save() {
    setError(null);
    for (const { key, control } of fields) {
      const label = t.fields[key];
      const value = draft[key];
      if (value === undefined || value === saved[key]) continue;
      // `Number("")` is 0, which would silently store a threshold of nothing.
      if (control === "number" && String(value).trim() === "") {
        setError(t.enterNumber(label));
        return;
      }
      try {
        await updateSetting(key, control === "number" ? Number(value) : value);
      } catch (reason) {
        setError(t.fieldSaveFailed(label, String(reason)));
        return;
      }
      // The theme applies as soon as it is saved, not on the next launch.
      if (key === "ui.theme") setThemePreference(value as Theme);
      setSaved((previous) => ({ ...previous, [key]: value }));
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  function set(key: SettingKey, value: string | boolean) {
    setDraft((previous) => ({ ...previous, [key]: value }));
  }

  function control({ key, control, options, provider }: Field) {
    if (control === "model" && provider !== undefined) {
      const list = models[provider];
      if (list.state === "ready" && list.models.length > 0) {
        return modelSelect(key, provider, list.models);
      }
      return (
        <>
          <input
            id={key}
            type="text"
            value={String(draft[key])}
            onChange={(event) => {
              set(key, event.target.value);
            }}
          />
          {list.state === "no-key" && <small> {t.modelsNeedKey[provider]}</small>}
          {list.state === "failed" && <small> {t.modelsFailed(list.cause)}</small>}
        </>
      );
    }
    if (control === "checkbox") {
      return (
        <input
          id={key}
          type="checkbox"
          checked={draft[key] === true}
          onChange={(event) => {
            set(key, event.target.checked);
          }}
        />
      );
    }
    if (control === "select") {
      return (
        <select
          id={key}
          value={String(draft[key])}
          onChange={(event) => {
            set(key, event.target.value);
          }}
        >
          {options?.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        id={key}
        type={control}
        {...(control === "number" && { min: 0, step: "any" })}
        value={String(draft[key])}
        onChange={(event) => {
          set(key, event.target.value);
        }}
      />
    );
  }

  /** A picker of the key's models; the stored value stays a choice even if the API no longer lists it. */
  function modelSelect(key: SettingKey, provider: ModelProvider, listed: ModelOption[]) {
    const value = String(draft[key]);
    const choices: [string, string][] = listed.map((model) => [model.id, model.label]);
    if (value !== "" && !listed.some((model) => model.id === value)) choices.unshift([value, t.modelNotListed(value)]);
    if (provider === "imagegen") choices.unshift(["", t.imageModelOff]);
    return (
      <select
        id={key}
        value={value}
        onChange={(event) => {
          set(key, event.target.value);
        }}
      >
        {choices.map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    );
  }

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>{t.sections[id]}</h2>
      {children}
      {/* noValidate: a bad value is reported in the alert below, not in a browser bubble. */}
      <form aria-labelledby={headingId} noValidate onSubmit={handleSubmit}>
        {fields.map((field) => (
          <p key={field.key}>
            <label htmlFor={field.key}>{t.fields[field.key]}</label> {control(field)}
          </p>
        ))}
        <button type="submit">{t.save}</button>
        {error !== null && <p role="alert">{error}</p>}
      </form>
    </section>
  );
}

/** Each provider's models, fetched again whenever a key is saved or removed. */
function useModelLists(keysChanged: number): ModelLists {
  const [lists, setLists] = useState<ModelLists>({ anthropic: { state: "loading" }, imagegen: { state: "loading" } });

  useEffect(() => {
    let current = true;
    for (const provider of ["anthropic", "imagegen"] as const) {
      listModels(provider).then(
        (models) => {
          if (current) {
            setLists((previous) => ({
              ...previous,
              [provider]: models === null ? { state: "no-key" } : { state: "ready", models },
            }));
          }
        },
        (reason: unknown) => {
          if (current)
            setLists((previous) => ({ ...previous, [provider]: { state: "failed", cause: String(reason) } }));
        },
      );
    }
    return () => {
      current = false;
    };
  }, [keysChanged]);

  return lists;
}

export function Settings() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keysChanged, setKeysChanged] = useState(0);
  const models = useModelLists(keysChanged);

  useEffect(() => {
    getSettings().then(setSettings, (reason: unknown) => {
      setError(t.loadFailed(String(reason)));
    });
  }, []);

  return (
    <main>
      <h1>{t.title}</h1>
      <section aria-labelledby="api-keys">
        <h2 id="api-keys">{t.apiKeysHeading}</h2>
        {SECRETS.map((secret) => (
          <SecretRow
            key={secret.name}
            {...secret}
            onChanged={() => {
              setKeysChanged((count) => count + 1);
            }}
          />
        ))}
      </section>
      {error !== null && <p role="alert">{error}</p>}
      {settings !== null &&
        SECTIONS.map((section) => (
          <SettingsSection key={section.id} {...section} settings={settings} models={models}>
            {section.id === "cost" && <MonthSpend />}
          </SettingsSection>
        ))}
    </main>
  );
}
