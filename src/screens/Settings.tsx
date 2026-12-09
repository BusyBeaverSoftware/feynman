import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { monthToDateSpend } from "../ipc/cost";
import { deleteSecret, hasSecret, setSecret, type SecretName } from "../ipc/secrets";
import { getSettings, updateSetting, type AppSettings } from "../ipc/settings";
import { formatUsd } from "./cost";

const SECRETS: readonly { name: SecretName; label: string }[] = [
  { name: "anthropic", label: "Anthropic API key" },
  { name: "youtube", label: "YouTube Data API key" },
  { name: "imagegen", label: "Image API key" },
];

type SettingKey = keyof AppSettings;

interface Field {
  key: SettingKey;
  label: string;
  control: "text" | "number" | "checkbox" | "select";
  /** For a select: each value with its label. */
  options?: readonly (readonly [string, string])[];
}

const SECTIONS: readonly { title: string; fields: readonly Field[] }[] = [
  {
    title: "Models",
    fields: [
      { key: "models.planner", label: "Planner model", control: "text" },
      { key: "models.writer", label: "Writer model", control: "text" },
      { key: "models.grader", label: "Grader model", control: "text" },
    ],
  },
  {
    title: "Cost",
    fields: [
      { key: "cost.confirmAboveUsd", label: "Confirm generations above (USD)", control: "number" },
      { key: "cost.monthlyWarnUsd", label: "Monthly spend warning (USD)", control: "number" },
    ],
  },
  {
    title: "Media",
    fields: [
      { key: "media.videoEnabled", label: "Include videos", control: "checkbox" },
      { key: "media.imageModel", label: "Image model", control: "text" },
    ],
  },
  {
    title: "Narration",
    fields: [
      { key: "tts.voice", label: "Narration voice", control: "text" },
      { key: "tts.autoNarrate", label: "Narrate new lessons automatically", control: "checkbox" },
    ],
  },
  {
    title: "Theme",
    fields: [
      {
        key: "ui.theme",
        label: "Colour theme",
        control: "select",
        options: [
          ["system", "System"],
          ["light", "Light"],
          ["dark", "Dark"],
        ],
      },
    ],
  },
];

/** One key: whether it is stored, and a way to replace or remove it. Its value is never read back. */
function SecretRow({ name, label }: { name: SecretName; label: string }) {
  // null until the keyring has answered, so "Not set" never flashes up for a stored key.
  const [isSet, setIsSet] = useState<boolean | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = `${name}-key`;

  useEffect(() => {
    hasSecret(name).then(setIsSet, (reason: unknown) => {
      setError(`Could not check for a saved key: ${String(reason)}`);
    });
  }, [name]);

  async function change(action: () => Promise<void>, failure: string) {
    setError(null);
    try {
      await action();
      setValue("");
      setIsSet(await hasSecret(name));
    } catch (reason) {
      setError(`${failure}: ${String(reason)}`);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void change(() => setSecret(name, value), "Could not save the key");
  }

  return (
    <form aria-label={label} onSubmit={handleSubmit}>
      {isSet !== null && (
        <>
          <label htmlFor={id}>{label}</label> <span>{isSet ? "Set" : "Not set"}</span>{" "}
          <input
            id={id}
            type="password"
            autoComplete="off"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          />
          <button type="submit">{isSet ? "Replace" : "Save"}</button>
          {isSet && (
            <button
              type="button"
              onClick={() => {
                void change(() => deleteSecret(name), "Could not remove the key");
              }}
            >
              Remove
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
      setError(`Could not load this month's spend: ${String(reason)}`);
    });
  }, []);

  return (
    <>
      {spend !== undefined && <p>This month: {formatUsd(spend)}</p>}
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
  title: string;
  fields: readonly Field[];
  settings: AppSettings;
  children?: ReactNode;
}) {
  const { title, fields, settings, children } = props;
  const [saved, setSaved] = useState(() => toDraft(fields, settings));
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const headingId = `settings-${title.toLowerCase()}`;

  async function save() {
    setError(null);
    for (const { key, label, control } of fields) {
      const value = draft[key];
      if (value === undefined || value === saved[key]) continue;
      // `Number("")` is 0, which would silently store a threshold of nothing.
      if (control === "number" && String(value).trim() === "") {
        setError(`Could not save ${label}: enter a number`);
        return;
      }
      try {
        await updateSetting(key, control === "number" ? Number(value) : value);
      } catch (reason) {
        setError(`Could not save ${label}: ${String(reason)}`);
        return;
      }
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

  function control({ key, control, options }: Field) {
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

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>{title}</h2>
      {children}
      {/* noValidate: a bad value is reported in the alert below, not in a browser bubble. */}
      <form aria-labelledby={headingId} noValidate onSubmit={handleSubmit}>
        {fields.map((field) => (
          <p key={field.key}>
            <label htmlFor={field.key}>{field.label}</label> {control(field)}
          </p>
        ))}
        <button type="submit">Save</button>
        {error !== null && <p role="alert">{error}</p>}
      </form>
    </section>
  );
}

export function Settings() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getSettings().then(setSettings, (reason: unknown) => {
      setError(`Could not load the settings: ${String(reason)}`);
    });
  }, []);

  return (
    <main>
      <h1>Settings</h1>
      <section aria-labelledby="api-keys">
        <h2 id="api-keys">API keys</h2>
        {SECRETS.map((secret) => (
          <SecretRow key={secret.name} {...secret} />
        ))}
      </section>
      {error !== null && <p role="alert">{error}</p>}
      {settings !== null &&
        SECTIONS.map((section) => (
          <SettingsSection key={section.title} {...section} settings={settings}>
            {section.title === "Cost" && <MonthSpend />}
          </SettingsSection>
        ))}
    </main>
  );
}
