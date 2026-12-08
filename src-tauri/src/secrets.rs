//! API keys in the Linux Secret Service. Write-only from the webview: there is deliberately no
//! command that returns a value (DEC-08, DEC-22). Never log a value or put one in an error.

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// The Secret Service "service" every Feynman secret is filed under.
pub const SERVICE: &str = "feynman";

/// The secrets Feynman knows about. Any other name is rejected.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SecretName {
    Anthropic,
    Youtube,
    Imagegen,
}

impl SecretName {
    /// The Secret Service "account" this secret is filed under.
    pub fn account(&self) -> &'static str {
        match self {
            Self::Anthropic => "anthropic",
            Self::Youtube => "youtube",
            Self::Imagegen => "imagegen",
        }
    }
}

impl FromStr for SecretName {
    type Err = SecretError;

    fn from_str(name: &str) -> Result<Self, Self::Err> {
        match name {
            "anthropic" => Ok(Self::Anthropic),
            "youtube" => Ok(Self::Youtube),
            "imagegen" => Ok(Self::Imagegen),
            _ => Err(SecretError::UnknownName),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum SecretError {
    #[error("unknown secret name")]
    UnknownName,
    #[error("the value is empty")]
    EmptyValue,
    #[error("keyring: {0}")]
    Keyring(#[from] keyring::Error),
}

/// Where secrets are kept. `get` is for the backend only: never expose it as a command.
pub trait SecretStore: Send + Sync {
    fn set(&self, name: SecretName, value: &str) -> Result<(), SecretError>;
    fn get(&self, name: SecretName) -> Result<Option<String>, SecretError>;
    /// Removing a secret that is not stored succeeds.
    fn delete(&self, name: SecretName) -> Result<(), SecretError>;
}

/// The real store: the desktop's Secret Service (GNOME Keyring or KWallet).
pub struct KeyringStore;

impl KeyringStore {
    fn entry(name: SecretName) -> Result<keyring::Entry, SecretError> {
        Ok(keyring::Entry::new(SERVICE, name.account())?)
    }
}

impl SecretStore for KeyringStore {
    fn set(&self, name: SecretName, value: &str) -> Result<(), SecretError> {
        Ok(Self::entry(name)?.set_password(value)?)
    }

    fn get(&self, name: SecretName) -> Result<Option<String>, SecretError> {
        match Self::entry(name)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    fn delete(&self, name: SecretName) -> Result<(), SecretError> {
        match Self::entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.into()),
        }
    }
}

/// A store that forgets everything on exit, so tests never touch the real keyring.
#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<SecretName, String>>);

impl MemoryStore {
    fn values(&self) -> MutexGuard<'_, HashMap<SecretName, String>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl SecretStore for MemoryStore {
    fn set(&self, name: SecretName, value: &str) -> Result<(), SecretError> {
        self.values().insert(name, value.to_owned());
        Ok(())
    }

    fn get(&self, name: SecretName) -> Result<Option<String>, SecretError> {
        Ok(self.values().get(&name).cloned())
    }

    fn delete(&self, name: SecretName) -> Result<(), SecretError> {
        self.values().remove(&name);
        Ok(())
    }
}

/// Tauri managed state holding the app's secret store.
pub struct Secrets(pub Arc<dyn SecretStore>);

fn store_secret(store: &dyn SecretStore, name: &str, value: &str) -> Result<(), SecretError> {
    let name = name.parse()?;
    let value = value.trim();
    if value.is_empty() {
        return Err(SecretError::EmptyValue);
    }
    store.set(name, value)
}

fn secret_exists(store: &dyn SecretStore, name: &str) -> Result<bool, SecretError> {
    Ok(store.get(name.parse()?)?.is_some())
}

fn remove_secret(store: &dyn SecretStore, name: &str) -> Result<(), SecretError> {
    store.delete(name.parse()?)
}

// `async` runs these off the main thread: the keyring may block on a desktop unlock prompt.

#[tauri::command(async)]
pub fn set_secret(state: tauri::State<'_, Secrets>, name: String, value: String) -> Result<(), String> {
    store_secret(state.0.as_ref(), &name, &value).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn has_secret(state: tauri::State<'_, Secrets>, name: String) -> Result<bool, String> {
    secret_exists(state.0.as_ref(), &name).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn delete_secret(state: tauri::State<'_, Secrets>, name: String) -> Result<(), String> {
    remove_secret(state.0.as_ref(), &name).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [SecretName; 3] = [SecretName::Anthropic, SecretName::Youtube, SecretName::Imagegen];

    #[test]
    fn known_names_parse_to_their_keyring_account() {
        for account in ["anthropic", "youtube", "imagegen"] {
            let name: SecretName = account.parse().expect("known name");
            assert_eq!(name.account(), account);
        }
        assert_eq!(SERVICE, "feynman");
    }

    #[test]
    fn unknown_names_are_rejected_and_store_nothing() {
        let store = MemoryStore::default();
        for name in ["other", "Anthropic", ""] {
            assert!(matches!(
                store_secret(&store, name, "value"),
                Err(SecretError::UnknownName)
            ));
            assert!(matches!(secret_exists(&store, name), Err(SecretError::UnknownName)));
            assert!(matches!(remove_secret(&store, name), Err(SecretError::UnknownName)));
        }
        assert!(store.values().is_empty());
    }

    #[test]
    fn empty_values_are_rejected_and_store_nothing() {
        let store = MemoryStore::default();
        for value in ["", "   ", "\n\t"] {
            assert!(matches!(
                store_secret(&store, "anthropic", value),
                Err(SecretError::EmptyValue)
            ));
        }
        assert!(store.values().is_empty());
    }

    #[test]
    fn a_stored_secret_is_trimmed_and_reported_only_as_present() {
        let store = MemoryStore::default();
        assert!(!secret_exists(&store, "anthropic").expect("readable"));

        store_secret(&store, "anthropic", "  test-value\n").expect("stored");

        assert!(secret_exists(&store, "anthropic").expect("readable"));
        assert_eq!(
            store.get(SecretName::Anthropic).expect("readable").as_deref(),
            Some("test-value")
        );
        for other in ALL.into_iter().filter(|name| *name != SecretName::Anthropic) {
            assert_eq!(store.get(other).expect("readable"), None);
        }
    }

    #[test]
    fn a_deleted_secret_is_no_longer_present_and_the_others_stay() {
        let store = MemoryStore::default();
        store_secret(&store, "youtube", "video-value").expect("stored");
        store_secret(&store, "anthropic", "test-value").expect("stored");

        remove_secret(&store, "youtube").expect("removed");

        assert!(!secret_exists(&store, "youtube").expect("readable"));
        assert!(secret_exists(&store, "anthropic").expect("readable"));
        remove_secret(&store, "youtube").expect("removing it again is fine");
    }
}
