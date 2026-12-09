//! Base64 with the standard alphabet and padding (RFC 4648 section 4), for the images in a request.

const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        // The chunk's bytes at the top of 24 bits; a short chunk is filled with zeros.
        let group = (0..3).fold(0_u32, |group, at| {
            (group << 8) | u32::from(chunk.get(at).copied().unwrap_or(0))
        });
        // `n` bytes make `n + 1` characters; padding makes up the four.
        for at in 0..4 {
            if at <= chunk.len() {
                let sextet = (group >> (18 - 6 * at)) & 0x3f;
                out.push(char::from(ALPHABET[sextet as usize]));
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// The bytes that standard-alphabet base64 `text` stands for, or `None` when it is not valid.
/// Padding is optional; whitespace (as some APIs wrap lines) is skipped.
pub fn decode(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut group, mut bits) = (0_u32, 0_u32);
    let mut chars = text.bytes().filter(|byte| !byte.is_ascii_whitespace());
    for byte in chars.by_ref().take_while(|byte| *byte != b'=') {
        let sextet = ALPHABET.iter().position(|letter| *letter == byte)?;
        group = (group << 6) | u32::try_from(sextet).ok()?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(u8::try_from((group >> bits) & 0xff).ok()?);
        }
    }
    // Only padding may follow the first `=`.
    chars.all(|byte| byte == b'=').then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_rfc_4648_test_vectors() {
        for (input, expected) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(encode(input.as_bytes()), expected, "{input:?}");
        }
    }

    #[test]
    fn uses_the_standard_alphabet_for_high_values() {
        assert_eq!(encode(&[0xfb, 0xef, 0xbe]), "++++");
        assert_eq!(encode(&[0xff, 0xff, 0xff]), "////");
    }

    #[test]
    fn decodes_what_encode_makes() {
        for input in ["", "f", "fo", "foo", "foob", "fooba", "foobar"] {
            assert_eq!(
                decode(&encode(input.as_bytes())),
                Some(input.as_bytes().to_vec()),
                "{input:?}"
            );
        }
        assert_eq!(decode("++++"), Some(vec![0xfb, 0xef, 0xbe]));
        assert_eq!(decode("Zm9v\nYmFy"), Some(b"foobar".to_vec()), "whitespace is skipped");
        assert_eq!(decode("Zg"), Some(b"f".to_vec()), "padding is optional");
    }

    #[test]
    fn refuses_text_that_is_not_base64() {
        for bad in ["Zm9v!", "Zg==x", "Zm 9v=Y", "-_-_"] {
            assert_eq!(decode(bad), None, "{bad:?}");
        }
    }
}
