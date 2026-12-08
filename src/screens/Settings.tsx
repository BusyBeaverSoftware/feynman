import { useEffect, useState, type FormEvent } from "react";
import { hasSecret, setSecret } from "../ipc/secrets";

/** Minimal settings: the Anthropic key only. ISSUE-023 completes this screen. */
export function Settings() {
  // null until the keyring has answered, so the input never flashes up for a stored key.
  const [keySet, setKeySet] = useState<boolean | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    hasSecret("anthropic").then(setKeySet, (reason: unknown) => {
      setError(`Could not check for a saved key: ${String(reason)}`);
    });
  }, []);

  async function save() {
    setError(null);
    try {
      await setSecret("anthropic", value);
      setValue("");
      setKeySet(await hasSecret("anthropic"));
    } catch (reason) {
      setError(`Could not save the key: ${String(reason)}`);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  return (
    <main>
      <h1>Settings</h1>
      <section aria-labelledby="api-keys">
        <h2 id="api-keys">API keys</h2>
        {keySet === true && <p>Key set</p>}
        {keySet === false && (
          <form onSubmit={handleSubmit}>
            <label htmlFor="anthropic-key">Anthropic API key</label>
            <input
              id="anthropic-key"
              type="password"
              autoComplete="off"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
              }}
            />
            <button type="submit">Save</button>
          </form>
        )}
        {error !== null && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}
