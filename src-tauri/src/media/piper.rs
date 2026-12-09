//! Speech synthesis with Piper, which ships as a resource directory and runs as a child process
//! (DEC-43).

use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

use crate::ai::BoxFuture;

/// How many lines of Piper's stderr an error carries.
const STDERR_LINES: usize = 5;

/// Mono 16-bit audio.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pcm {
    pub rate: u32,
    pub samples: Vec<i16>,
}

#[derive(Debug, thiserror::Error)]
pub enum TtsError {
    #[error("the Piper engine is not installed")]
    EngineMissing,
    #[error("Piper failed: {0}")]
    Engine(String),
    #[error("{0:?} is not a Piper voice name")]
    BadVoice(String),
    #[error("the voice's configuration is not valid: {0}")]
    VoiceConfig(String),
    #[error("network: {0}")]
    Network(String),
    #[error("the downloaded {0} does not match its checksum")]
    Checksum(String),
    #[error(transparent)]
    Io(#[from] io::Error),
}

pub trait SpeechEngine: Send + Sync {
    fn synth<'a>(&'a self, text: &'a str) -> BoxFuture<'a, Result<Pcm, TtsError>>;
}

/// The part of a voice's `.onnx.json` that Feynman reads.
#[derive(Deserialize)]
struct VoiceConfig {
    audio: AudioConfig,
}

#[derive(Deserialize)]
struct AudioConfig {
    sample_rate: u32,
}

/// The sample rate a voice speaks at, from the text of its `.onnx.json`.
pub(super) fn sample_rate(config: &[u8]) -> Result<u32, TtsError> {
    let config: VoiceConfig =
        serde_json::from_slice(config).map_err(|error| TtsError::VoiceConfig(error.to_string()))?;
    match config.audio.sample_rate {
        0 => Err(TtsError::VoiceConfig("the sample rate is zero".to_owned())),
        rate => Ok(rate),
    }
}

/// The directory holding `piper` and its data: the installed resource directory, or in debug
/// builds the one `scripts/fetch-piper.sh` fills.
pub fn locate_piper(resource_dir: &Path) -> Result<PathBuf, TtsError> {
    let installed = resource_dir.join("piper");
    if installed.join("piper").is_file() {
        return Ok(installed);
    }
    #[cfg(debug_assertions)]
    {
        let fetched = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/binaries/piper"));
        if fetched.join("piper").is_file() {
            return Ok(fetched.to_owned());
        }
    }
    Err(TtsError::EngineMissing)
}

/// The real engine.
pub struct PiperEngine {
    /// The directory holding `piper` and `espeak-ng-data/`.
    pub dir: PathBuf,
    /// The voice model; its configuration is beside it, as `<model>.json`.
    pub voice_onnx: PathBuf,
}

impl PiperEngine {
    async fn run(&self, text: &str) -> Result<Pcm, TtsError> {
        let mut config = self.voice_onnx.clone().into_os_string();
        config.push(".json");
        let rate = sample_rate(&std::fs::read(config)?)?;

        let mut child = Command::new(self.dir.join("piper"))
            .arg("-m")
            .arg(&self.voice_onnx)
            .arg("--espeak_data")
            .arg(self.dir.join("espeak-ng-data"))
            .args(["--output_raw", "-q"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let mut stdin = child.stdin.take().expect("stdin is piped");
        let mut stdout = child.stdout.take().expect("stdout is piped");
        let mut stderr = child.stderr.take().expect("stderr is piped");
        let (mut audio, mut log) = (Vec::new(), Vec::new());

        // All at once: Piper writes audio while it still reads, so writing all the text first
        // would stop both sides once the output pipe filled up.
        let (written, read, logged) = tokio::join!(
            async move {
                stdin.write_all(text.as_bytes()).await?;
                stdin.shutdown().await
                // Dropping `stdin` here closes it, which tells Piper the text has ended.
            },
            stdout.read_to_end(&mut audio),
            stderr.read_to_end(&mut log),
        );
        let status = child.wait().await?;

        // The exit status first: a Piper that dies early also breaks the pipe being written.
        if !status.success() {
            let log = String::from_utf8_lossy(&log);
            let lines: Vec<&str> = log.trim_end().lines().collect();
            let last = lines[lines.len().saturating_sub(STDERR_LINES)..].join("\n");
            return Err(TtsError::Engine(format!("{status}: {last}")));
        }
        written?;
        read?;
        logged?;

        let samples = audio
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&pair| i16::from_le_bytes(pair))
            .collect();
        Ok(Pcm { rate, samples })
    }
}

impl SpeechEngine for PiperEngine {
    fn synth<'a>(&'a self, text: &'a str) -> BoxFuture<'a, Result<Pcm, TtsError>> {
        Box::pin(self.run(text))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::TempDir;

    /// An engine whose `piper` is a shell script that echoes the text back as "audio". It is a
    /// link to a checked-in file: running a file the test had just written can fail as busy.
    fn fake_engine(dir: &Path, voice: &str) -> PiperEngine {
        let script = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/fake-piper.sh");
        std::os::unix::fs::symlink(script, dir.join("piper")).expect("link");
        let voice_onnx = dir.join(format!("{voice}.onnx"));
        std::fs::write(
            dir.join(format!("{voice}.onnx.json")),
            r#"{"audio": {"sample_rate": 16000}}"#,
        )
        .expect("written");
        PiperEngine {
            dir: dir.to_owned(),
            voice_onnx,
        }
    }

    #[tokio::test]
    async fn the_output_is_read_as_little_endian_samples_at_the_voices_rate() {
        let dir = TempDir::new();

        let pcm = fake_engine(&dir.0, "voice").synth("abcd").await.expect("spoken");

        assert_eq!(pcm.rate, 16_000);
        assert_eq!(pcm.samples, [0x6261, 0x6463]);
    }

    #[tokio::test]
    async fn text_longer_than_the_pipe_buffers_does_not_deadlock() {
        let dir = TempDir::new();
        let text = "ab".repeat(1 << 20);
        let engine = fake_engine(&dir.0, "voice");

        let pcm = tokio::time::timeout(std::time::Duration::from_secs(30), engine.synth(&text))
            .await
            .expect("finished")
            .expect("spoken");

        assert_eq!(pcm.samples.len(), 1 << 20);
    }

    #[tokio::test]
    async fn a_failed_run_reports_the_last_lines_of_stderr() {
        let dir = TempDir::new();

        let result = fake_engine(&dir.0, "fail").synth("hello").await;

        let Err(TtsError::Engine(message)) = result else {
            panic!("expected an engine error, got {result:?}");
        };
        assert!(message.contains("line 3\nline 4\nline 5\nline 6\nboom"), "{message}");
        assert!(!message.contains("line 2"), "{message}");
    }

    #[test]
    fn a_voice_configuration_needs_a_positive_sample_rate() {
        assert_eq!(
            sample_rate(br#"{"audio": {"sample_rate": 22050}}"#).expect("rate"),
            22_050
        );
        for bad in [r#"{"audio": {"sample_rate": 0}}"#, "{}", "not json"] {
            let result = sample_rate(bad.as_bytes());

            assert!(matches!(result, Err(TtsError::VoiceConfig(_))), "{bad}");
        }
    }

    #[test]
    fn piper_is_found_in_the_resource_directory() {
        let dir = TempDir::new();
        std::fs::create_dir_all(dir.0.join("piper")).expect("directory");
        std::fs::write(dir.0.join("piper/piper"), b"").expect("written");

        assert_eq!(locate_piper(&dir.0).expect("found"), dir.0.join("piper"));
    }
}
