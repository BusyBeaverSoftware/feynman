//! Piper voices, downloaded on first use into `runtimes/piper/` and checked against their hashes.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;

use super::piper::{sample_rate, TtsError};

pub const VOICES_URL: &str = "https://huggingface.co";
const REPOSITORY: &str = "rhasspy/piper-voices";
const REVISION: &str = "v1.0.0";
// PLACEHOLDER values. There is no whole-request timeout: a 63 MB model may take long.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const READ_TIMEOUT: Duration = Duration::from_secs(30);

/// The hashes of the voices Feynman pins: the model's and its configuration's.
const PINNED: &[(&str, &str, &str)] = &[(
    "en_US-lessac-medium",
    "5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f",
    "efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0",
)];

/// One download at a time, so callers that ask together do not fetch the same files twice.
static DOWNLOAD: Mutex<()> = Mutex::const_new(());

/// The client voices are downloaded with.
pub fn http_client() -> Result<reqwest::Client, TtsError> {
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .build()
        .map_err(network)
}

/// The path of the voice's `.onnx` model, downloading it and its `.onnx.json` if they are not in
/// `<runtimes_dir>/piper/` yet. A file is there only once it has passed its check.
/// `base_url` is [`VOICES_URL`] outside tests.
pub async fn ensure_voice(
    http: &reqwest::Client,
    base_url: &str,
    runtimes_dir: &Path,
    voice: &str,
) -> Result<PathBuf, TtsError> {
    let folder = folder(voice)?;
    let dir = runtimes_dir.join("piper");
    let model = dir.join(format!("{voice}.onnx"));
    let config = dir.join(format!("{voice}.onnx.json"));

    let _one_at_a_time = DOWNLOAD.lock().await;
    if model.is_file() && config.is_file() {
        return Ok(model);
    }
    fs::create_dir_all(&dir)?;
    let files = format!("{base_url}/{REPOSITORY}/resolve/{REVISION}/{folder}/{voice}");
    let pinned = PINNED.iter().find(|(name, ..)| *name == voice);

    if !config.is_file() {
        let url = format!("{files}.onnx.json");
        download(http, &url, &config, |bytes_hash, part| match pinned {
            Some((.., hash)) => check(bytes_hash, hash, &config),
            None => sample_rate(&fs::read(part)?).map(drop),
        })
        .await?;
    }
    if !model.is_file() {
        let expected = match pinned {
            Some((_, hash, _)) => (*hash).to_owned(),
            None => published_hash(http, base_url, &folder, voice).await?,
        };
        let url = format!("{files}.onnx");
        download(http, &url, &model, |hash, _| check(hash, &expected, &model)).await?;
    }
    Ok(model)
}

/// Where the repository keeps `<ll>_<CC>-<name>-<quality>`. The name comes from a setting and
/// becomes part of paths and URLs, so anything else is refused.
fn folder(voice: &str) -> Result<String, TtsError> {
    let bad = || TtsError::BadVoice(voice.to_owned());
    let parts: Vec<&str> = voice.split('-').collect();
    let &[locale, name, quality] = parts.as_slice() else {
        return Err(bad());
    };
    let (language, country) = locale.split_once('_').ok_or_else(bad)?;
    let valid = (2..=3).contains(&language.len())
        && language.bytes().all(|b| b.is_ascii_lowercase())
        && country.len() == 2
        && country.bytes().all(|b| b.is_ascii_uppercase())
        && !name.is_empty()
        && name.chars().all(|c| c.is_alphanumeric() || c == '_')
        && ["x_low", "low", "medium", "high"].contains(&quality);
    if !valid {
        return Err(bad());
    }
    Ok(format!("{language}/{locale}/{name}/{quality}"))
}

/// The model's sha256 as the repository lists it (its Git LFS object id).
async fn published_hash(http: &reqwest::Client, base_url: &str, folder: &str, voice: &str) -> Result<String, TtsError> {
    #[derive(Deserialize)]
    struct Entry {
        path: String,
        lfs: Option<Lfs>,
    }
    #[derive(Deserialize)]
    struct Lfs {
        oid: String,
    }

    let url = format!("{base_url}/api/models/{REPOSITORY}/tree/{REVISION}/{folder}");
    let entries: Vec<Entry> = get(http, &url).await?.json().await.map_err(network)?;
    let path = format!("{folder}/{voice}.onnx");
    entries
        .into_iter()
        .find(|entry| entry.path == path)
        .and_then(|entry| entry.lfs)
        .map(|lfs| lfs.oid)
        .ok_or_else(|| TtsError::Network(format!("{url} lists no checksum for {voice}.onnx")))
}

async fn get(http: &reqwest::Client, url: &str) -> Result<reqwest::Response, TtsError> {
    http.get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(network)
}

/// Downloads `url` to `<target>.part`, hashing as it writes, and renames it to `target` if
/// `verify` accepts the hash and the file. Otherwise the `.part` file is removed.
async fn download(
    http: &reqwest::Client,
    url: &str,
    target: &Path,
    verify: impl FnOnce(&str, &Path) -> Result<(), TtsError>,
) -> Result<(), TtsError> {
    let mut part = target.as_os_str().to_owned();
    part.push(".part");
    let part = PathBuf::from(part);

    let result = async {
        let mut response = get(http, url).await?;
        let mut file = fs::File::create(&part)?;
        let mut hasher = Sha256::new();
        while let Some(chunk) = response.chunk().await.map_err(network)? {
            hasher.update(&chunk);
            file.write_all(&chunk)?;
        }
        file.sync_all()?;
        verify(&format!("{:x}", hasher.finalize()), &part)?;
        fs::rename(&part, target)?;
        Ok(())
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_file(&part); // best effort: the first error is the one to report
    }
    result
}

fn check(actual: &str, expected: &str, target: &Path) -> Result<(), TtsError> {
    if actual == expected {
        return Ok(());
    }
    let name = target.file_name().unwrap_or_default().to_string_lossy();
    Err(TtsError::Checksum(name.into_owned()))
}

fn network(error: reqwest::Error) -> TtsError {
    TtsError::Network(error.to_string())
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;
    use crate::db::test_support::TempDir;

    const VOICE: &str = "en_GB-alan-medium";
    const FILES: &str = "/rhasspy/piper-voices/resolve/v1.0.0/en/en_GB/alan/medium";
    const TREE: &str = "/api/models/rhasspy/piper-voices/tree/v1.0.0/en/en_GB/alan/medium";
    const CONFIG: &str = r#"{"audio": {"sample_rate": 22050}}"#;
    /// The SHA-256 of `abc`.
    const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    async fn mount(server: &MockServer, route: &str, response: ResponseTemplate) {
        Mock::given(method("GET"))
            .and(path(route))
            .respond_with(response)
            .mount(server)
            .await;
    }

    /// A repository serving `VOICE` with the model bytes `abc`, listed under `hash`.
    async fn repository(hash: &str, config: &str) -> MockServer {
        let server = MockServer::start().await;
        let tree = json!([
            {"type": "file", "path": "en/en_GB/alan/medium/MODEL_CARD"},
            {"type": "file", "path": format!("en/en_GB/alan/medium/{VOICE}.onnx"), "lfs": {"oid": hash}},
        ]);
        mount(&server, TREE, ResponseTemplate::new(200).set_body_json(tree)).await;
        mount(
            &server,
            &format!("{FILES}/{VOICE}.onnx"),
            ResponseTemplate::new(200).set_body_bytes(b"abc"),
        )
        .await;
        mount(
            &server,
            &format!("{FILES}/{VOICE}.onnx.json"),
            ResponseTemplate::new(200).set_body_string(config),
        )
        .await;
        server
    }

    async fn ensure(server: &MockServer, dir: &TempDir, voice: &str) -> Result<PathBuf, TtsError> {
        let http = http_client().expect("client");
        ensure_voice(&http, &server.uri(), &dir.0, voice).await
    }

    fn files(dir: &TempDir) -> Vec<String> {
        let Ok(entries) = fs::read_dir(dir.0.join("piper")) else {
            return Vec::new();
        };
        let mut names: Vec<String> = entries
            .map(|entry| entry.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    async fn requests(server: &MockServer) -> usize {
        server.received_requests().await.expect("recording is on").len()
    }

    #[tokio::test]
    async fn a_good_hash_leaves_both_files_and_a_second_call_asks_for_nothing() {
        let server = repository(ABC, CONFIG).await;
        let dir = TempDir::new();

        let model = ensure(&server, &dir, VOICE).await.expect("downloaded");

        assert_eq!(model, dir.0.join("piper").join(format!("{VOICE}.onnx")));
        assert_eq!(fs::read(&model).expect("model"), b"abc");
        assert_eq!(files(&dir), [format!("{VOICE}.onnx"), format!("{VOICE}.onnx.json")]);
        let after_first = requests(&server).await;

        assert_eq!(ensure(&server, &dir, VOICE).await.expect("cached"), model);
        assert_eq!(requests(&server).await, after_first);
    }

    #[tokio::test]
    async fn callers_asking_together_share_one_download() {
        let server = repository(ABC, CONFIG).await;
        let dir = TempDir::new();

        let (first, second) = tokio::join!(ensure(&server, &dir, VOICE), ensure(&server, &dir, VOICE));

        assert_eq!(first.expect("first"), second.expect("second"));
        assert_eq!(requests(&server).await, 3); // configuration, listing, model
    }

    #[tokio::test]
    async fn a_bad_model_hash_removes_the_part_file() {
        let server = repository(&"0".repeat(64), CONFIG).await;
        let dir = TempDir::new();

        let result = ensure(&server, &dir, VOICE).await;

        assert!(matches!(result, Err(TtsError::Checksum(name)) if name == format!("{VOICE}.onnx")));
        assert_eq!(files(&dir), [format!("{VOICE}.onnx.json")]);
    }

    #[tokio::test]
    async fn the_default_voice_is_checked_against_the_pinned_hashes_not_the_listing() {
        let server = MockServer::start().await;
        mount(
            &server,
            "/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json",
            ResponseTemplate::new(200).set_body_string(CONFIG),
        )
        .await;
        let dir = TempDir::new();

        let result = ensure(&server, &dir, "en_US-lessac-medium").await;

        assert!(matches!(result, Err(TtsError::Checksum(_))), "{result:?}");
        assert!(files(&dir).is_empty());
        assert_eq!(requests(&server).await, 1);
    }

    #[tokio::test]
    async fn a_configuration_that_does_not_parse_is_not_kept() {
        let server = repository(ABC, "<html>").await;
        let dir = TempDir::new();

        let result = ensure(&server, &dir, VOICE).await;

        assert!(matches!(result, Err(TtsError::VoiceConfig(_))), "{result:?}");
        assert!(files(&dir).is_empty());
    }

    #[tokio::test]
    async fn a_failed_download_is_a_network_error() {
        let server = MockServer::start().await; // everything is 404
        let dir = TempDir::new();

        let result = ensure(&server, &dir, VOICE).await;

        assert!(matches!(result, Err(TtsError::Network(_))), "{result:?}");
        assert!(files(&dir).is_empty());
    }

    #[tokio::test]
    async fn a_name_that_is_not_a_voice_is_refused_before_any_request() {
        let server = MockServer::start().await;
        let dir = TempDir::new();

        for voice in [
            "",
            "lessac",
            "en_US-lessac",
            "en-lessac-medium",
            "en_US-../..-medium",
            "en_US-a/b-medium",
            "en_US-lessac-huge",
            "EN_us-lessac-medium",
        ] {
            let result = ensure(&server, &dir, voice).await;

            assert!(matches!(result, Err(TtsError::BadVoice(_))), "{voice:?}");
        }
        assert_eq!(requests(&server).await, 0);
        assert_eq!(
            folder("en_US-libritts_r-x_low").expect("a voice"),
            "en/en_US/libritts_r/x_low"
        );
    }
}
