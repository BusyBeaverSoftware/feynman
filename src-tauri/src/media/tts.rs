//! Text to narration audio: speak it, then encode it as Ogg Opus.

use super::opus::encode_ogg_opus;
use super::piper::{SpeechEngine, TtsError};

/// An Ogg Opus file of `text` being spoken. The encoder resamples the engine's audio.
pub async fn synthesize(engine: &dyn SpeechEngine, text: &str) -> Result<Vec<u8>, TtsError> {
    Ok(encode_ogg_opus(&engine.synth(text).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::BoxFuture;
    use crate::media::piper::{locate_piper, Pcm, PiperEngine};

    /// Returns half a second of silence for "hello", and fails for anything else.
    struct FakeEngine;

    impl SpeechEngine for FakeEngine {
        fn synth<'a>(&'a self, text: &'a str) -> BoxFuture<'a, Result<Pcm, TtsError>> {
            Box::pin(async move {
                if text != "hello" {
                    return Err(TtsError::EngineMissing);
                }
                Ok(Pcm {
                    rate: 22_050,
                    samples: vec![0; 11_025],
                })
            })
        }
    }

    #[tokio::test]
    async fn the_engines_audio_is_returned_as_ogg_opus() {
        let file = synthesize(&FakeEngine, "hello").await.expect("synthesised");

        assert!(file.starts_with(b"OggS"));
        assert!(file.windows(8).any(|window| window == b"OpusHead"));
    }

    #[tokio::test]
    async fn an_engine_error_is_passed_on() {
        let result = synthesize(&FakeEngine, "goodbye").await;

        assert!(matches!(result, Err(TtsError::EngineMissing)));
    }

    /// Run by hand: `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored piper_speaks`
    /// after `make piper`, with the default voice in `src-tauri/binaries/voices/piper/` or in the
    /// dev app's `runtimes/piper/`. Leaves the audio in the temp directory to listen to.
    #[tokio::test]
    #[ignore = "needs the real Piper and a downloaded voice"]
    async fn piper_speaks() {
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let home = std::path::PathBuf::from(std::env::var_os("HOME").expect("HOME"));
        let voice_onnx = [
            manifest.join("binaries/voices"),
            home.join(".local/share/com.feynman.app.dev/runtimes"),
        ]
        .into_iter()
        .map(|runtimes| runtimes.join("piper/en_US-lessac-medium.onnx"))
        .find(|path| path.is_file())
        .expect("a cached en_US-lessac-medium voice");
        let engine = PiperEngine {
            dir: locate_piper(manifest).expect("run `make piper` first"),
            voice_onnx,
        };
        let text = "Feynman says: if you cannot explain it simply, you do not understand it well enough.";

        let pcm = engine.synth(text).await.expect("spoken");
        let file = synthesize(&engine, text).await.expect("synthesised");

        let seconds = pcm.samples.len() as f64 / f64::from(pcm.rate);
        assert!((2.0..20.0).contains(&seconds), "{seconds} s");
        assert!(pcm.samples.iter().any(|sample| sample.unsigned_abs() > 1000), "silence");
        let output = std::env::temp_dir().join("feynman-piper-speaks.opus");
        std::fs::write(&output, &file).expect("written");
        println!(
            "{seconds:.2} s at {} Hz, {} bytes: {}",
            pcm.rate,
            file.len(),
            output.display()
        );
    }
}
