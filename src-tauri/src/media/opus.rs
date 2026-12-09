//! Narration audio: PCM from the speech engine to Ogg Opus (RFC 7845), mono at 32 kbit/s
//! (DEC-44).

use audiopus::coder::Encoder;
use audiopus::{Application, Bitrate, Channels, SampleRate};
use ogg::{PacketWriteEndInfo, PacketWriter};

use super::piper::Pcm;

const BITS_PER_SECOND: i32 = 32_000;
/// Opus counts granule positions and pre-skip at 48 kHz, whatever rate was encoded.
const GRANULE_RATE: u64 = 48_000;
/// The encoder's delay (6.5 ms), which a player drops from the start.
const PRE_SKIP: u16 = 312;
/// 20 ms.
const FRAMES_PER_SECOND: u32 = 50;
/// One second of audio per page, so a player can seek.
const PACKETS_PER_PAGE: u64 = 50;
/// The largest packet libopus recommends allowing for.
const MAX_PACKET: usize = 4000;
/// Identifies the one logical stream in the file, so any value does.
const SERIAL: u32 = 1;
const VENDOR: &str = "feynman";

/// Linear interpolation between neighbouring samples.
pub fn resample_linear(pcm: &Pcm, to: u32) -> Pcm {
    if pcm.rate == to || pcm.samples.is_empty() {
        return Pcm {
            rate: to,
            samples: pcm.samples.clone(),
        };
    }
    let (from, to_wide) = (u64::from(pcm.rate), u64::from(to));
    let len = pcm.samples.len() as u64 * to_wide / from;
    let last = pcm.samples.len() - 1;
    let samples = (0..len)
        .map(|i| {
            // Output sample `i` falls `fraction / to` of the way from `index` to the next.
            let position = i * from;
            let index = (position / to_wide) as usize;
            let fraction = (position % to_wide) as i64;
            let a = i64::from(pcm.samples[index.min(last)]);
            let b = i64::from(pcm.samples[(index + 1).min(last)]);
            // Between `a` and `b`, so it fits.
            (a + (b - a) * fraction / i64::from(to)) as i16
        })
        .collect();
    Pcm { rate: to, samples }
}

/// An Ogg Opus file of `pcm`, which is at the voice's own rate. 16 kHz is encoded as it is; any
/// other rate is resampled to 24 kHz first.
pub fn encode_ogg_opus(pcm: &Pcm) -> Vec<u8> {
    let (rate, opus_rate) = match pcm.rate {
        16_000 => (16_000, SampleRate::Hz16000),
        _ => (24_000, SampleRate::Hz24000),
    };
    let audio = resample_linear(pcm, rate).samples;

    let mut encoder =
        Encoder::new(opus_rate, Channels::Mono, Application::Voip).expect("libopus accepts these settings");
    encoder
        .set_bitrate(Bitrate::BitsPerSecond(BITS_PER_SECOND))
        .expect("libopus accepts this bit rate");

    let end_granule = u64::from(PRE_SKIP) + audio.len() as u64 * GRANULE_RATE / u64::from(rate);
    let packet_granules = GRANULE_RATE / u64::from(FRAMES_PER_SECOND);
    // Enough frames to push the last input sample through the encoder's delay.
    let packets = end_granule.div_ceil(packet_granules);
    let frame_len = (rate / FRAMES_PER_SECOND) as usize;

    let mut ogg = PacketWriter::new(Vec::new());
    write(&mut ogg, opus_head(pcm.rate), PacketWriteEndInfo::EndPage, 0);
    write(&mut ogg, opus_tags(), PacketWriteEndInfo::EndPage, 0);

    let mut frames = audio.chunks(frame_len);
    let mut frame = vec![0; frame_len];
    let mut packet = [0; MAX_PACKET];
    for number in 1..=packets {
        // The last frame of input, and any after it, are padded with silence.
        let input = frames.next().unwrap_or_default();
        frame[..input.len()].copy_from_slice(input);
        frame[input.len()..].fill(0);
        let len = encoder
            .encode(&frame, &mut packet)
            .expect("a 20 ms frame can be encoded");

        let (end, granule) = if number == packets {
            // Short of the packet's end: a player drops the padding.
            (PacketWriteEndInfo::EndStream, end_granule)
        } else if number % PACKETS_PER_PAGE == 0 {
            (PacketWriteEndInfo::EndPage, number * packet_granules)
        } else {
            (PacketWriteEndInfo::NormalPacket, number * packet_granules)
        };
        write(&mut ogg, packet[..len].to_vec(), end, granule);
    }
    ogg.into_inner()
}

fn write(ogg: &mut PacketWriter<'_, Vec<u8>>, packet: Vec<u8>, end: PacketWriteEndInfo, granule: u64) {
    ogg.write_packet(packet, SERIAL, end, granule)
        .expect("writing to memory does not fail");
}

fn opus_head(input_rate: u32) -> Vec<u8> {
    let mut head = b"OpusHead".to_vec();
    head.extend([1, 1]); // version, channel count
    head.extend(PRE_SKIP.to_le_bytes());
    head.extend(input_rate.to_le_bytes());
    head.extend(0_i16.to_le_bytes()); // output gain
    head.push(0); // channel mapping family: mono or stereo
    head
}

fn opus_tags() -> Vec<u8> {
    let mut tags = b"OpusTags".to_vec();
    tags.extend((VENDOR.len() as u32).to_le_bytes());
    tags.extend(VENDOR.as_bytes());
    tags.extend(0_u32.to_le_bytes()); // no comments
    tags
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use audiopus::coder::Decoder;
    use ogg::{Packet, PacketReader};

    use super::*;

    fn sine(rate: u32, hertz: f64, seconds: f64) -> Pcm {
        let samples = (0..(f64::from(rate) * seconds) as usize)
            .map(|i| {
                // A phase offset keeps samples off the exact zeros, which would blur the count.
                let t = i as f64 / f64::from(rate);
                (10_000.0 * (std::f64::consts::TAU * hertz * t + 0.1).sin()) as i16
            })
            .collect();
        Pcm { rate, samples }
    }

    /// Repeatable white noise (xorshift).
    fn noise(rate: u32, seconds: usize) -> Pcm {
        let mut state = 0x2545_f491_4f6c_dd1d_u64;
        let samples = (0..rate as usize * seconds)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                (state >> 48) as i16
            })
            .collect();
        Pcm { rate, samples }
    }

    fn zero_crossings(samples: &[i16]) -> usize {
        samples.windows(2).filter(|pair| (pair[0] < 0) != (pair[1] < 0)).count()
    }

    fn packets(file: &[u8]) -> Vec<Packet> {
        let mut reader = PacketReader::new(Cursor::new(file));
        std::iter::from_fn(|| reader.read_packet().expect("valid Ogg")).collect()
    }

    #[test]
    fn resampling_keeps_the_length_ratio_and_the_pitch() {
        let input = sine(22_050, 1000.0, 2.0);

        let output = resample_linear(&input, 24_000);

        assert_eq!(output.rate, 24_000);
        let ratio = output.samples.len() as f64 / input.samples.len() as f64;
        assert!((ratio / (24_000.0 / 22_050.0) - 1.0).abs() <= 0.01, "{ratio}");
        let (before, after) = (zero_crossings(&input.samples), zero_crossings(&output.samples));
        assert!(before.abs_diff(after) * 100 <= before, "{before} -> {after}");
    }

    #[test]
    fn resampling_interpolates_between_neighbours() {
        let input = Pcm {
            rate: 1,
            samples: vec![0, 100, i16::MIN],
        };

        assert_eq!(
            resample_linear(&input, 2).samples,
            [0, 50, 100, -16_334, i16::MIN, i16::MIN]
        );
        assert_eq!(resample_linear(&input, 1), input);
    }

    #[test]
    fn a_minute_of_noise_is_at_most_300_000_bytes() {
        let file = encode_ogg_opus(&noise(22_050, 60));

        assert!(file.len() <= 300_000, "{} bytes", file.len());
        // Not trivially small either: the bit rate is near 32 kbit/s.
        assert!(file.len() >= 200_000, "{} bytes", file.len());
    }

    #[test]
    fn the_file_has_both_headers_the_exact_end_and_all_the_audio() {
        // Lengths ending part-way through a frame, on a frame, and inside the encoder's delay.
        for (rate, len) in [
            (22_050, 50_000),
            (22_050, 22_050),
            (16_000, 16_000),
            (22_050, 10),
            (22_050, 0),
        ] {
            let pcm = Pcm {
                rate,
                samples: noise(rate, 3).samples[..len].to_vec(),
            };

            let packets = packets(&encode_ogg_opus(&pcm));

            let head = &packets[0].data;
            assert_eq!(&head[..10], b"OpusHead\x01\x01");
            assert_eq!(head[10..12], 312_u16.to_le_bytes());
            assert_eq!(head[12..16], rate.to_le_bytes());
            assert_eq!(head.len(), 19);
            assert_eq!(packets[1].data, b"OpusTags\x07\x00\x00\x00feynman\x00\x00\x00\x00");

            let encoded_rate: u64 = if rate == 16_000 { 16_000 } else { 24_000 };
            let end = 312 + (len as u64 * encoded_rate / u64::from(rate)) * (48_000 / encoded_rate);
            let last = packets.last().expect("packets");
            assert!(last.last_in_stream());
            assert_eq!(last.absgp_page(), end, "{rate} Hz, {len} samples");

            let mut decoder = Decoder::new(SampleRate::Hz48000, Channels::Mono).expect("decoder");
            let mut output = [0_i16; 5760];
            let decoded: usize = packets[2..]
                .iter()
                .map(|packet| {
                    decoder
                        .decode(Some(&packet.data[..]), &mut output[..], false)
                        .expect("decodes")
                })
                .sum();
            // What a player keeps: after the pre-skip, up to the end granule.
            let played = (decoded as u64).min(last.absgp_page()) - 312;
            let expected = len as u64 * 48_000 / u64::from(rate);
            assert!(played.abs_diff(expected) <= 960, "{played} of {expected}");
        }
    }

    #[test]
    fn pages_end_every_second_with_increasing_positions() {
        let packets = packets(&encode_ogg_opus(&noise(16_000, 3)));

        let positions: Vec<u64> = packets[2..]
            .iter()
            .filter(|packet| packet.last_in_page())
            .map(Packet::absgp_page)
            .collect();
        assert_eq!(positions, [48_000, 96_000, 144_000, 144_312]);
    }
}
