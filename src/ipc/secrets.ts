import { invoke } from "@tauri-apps/api/core";

/** The secrets the backend accepts (src-tauri/src/secrets.rs). */
export type SecretName = "anthropic" | "youtube" | "imagegen";

/** Stores a secret in the OS keyring. */
export function setSecret(name: SecretName, value: string): Promise<void> {
  return invoke("set_secret", { name, value });
}

/** Removes a secret from the keyring. Succeeds if it was not stored. */
export function deleteSecret(name: SecretName): Promise<void> {
  return invoke("delete_secret", { name });
}

/** Whether a secret is stored. There is deliberately no way to read its value back. */
export function hasSecret(name: SecretName): Promise<boolean> {
  return invoke("has_secret", { name });
}
