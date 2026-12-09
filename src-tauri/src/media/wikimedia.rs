//! Image search on Wikimedia Commons.

use serde_json::Value;

use super::http::MediaHttp;
use super::{text, Candidate, MediaError};

const IMAGE_TYPES: [&str; 4] = ["image/jpeg", "image/png", "image/gif", "image/webp"];
/// Tags that separate words when they are removed; any other tag is removed without a trace.
const BREAKING_TAGS: [&str; 8] = ["br", "p", "div", "li", "ul", "table", "tr", "td"];

pub async fn search(http: &MediaHttp, query: &str) -> Result<Vec<Candidate>, MediaError> {
    let url = format!("{}/w/api.php", http.commons_base);
    let params = [
        ("action", "query"),
        ("generator", "search"),
        ("gsrnamespace", "6"),
        ("gsrsearch", query),
        // PLACEHOLDER (DECISIONS.md #24).
        ("gsrlimit", "10"),
        ("prop", "imageinfo"),
        ("iiprop", "url|extmetadata|mime"),
        ("iiurlwidth", "1024"),
        ("format", "json"),
        ("formatversion", "2"),
    ];
    Ok(parse(&http.get_json(&url, &params).await?))
}

/// The usable images in a `formatversion=2` response, best match first. A search with no results
/// has no `query` member.
pub fn parse(json: &Value) -> Vec<Candidate> {
    let mut pages: Vec<&Value> = json["query"]["pages"].as_array().into_iter().flatten().collect();
    // The API lists pages in no useful order; `index` is the search rank.
    pages.sort_by_key(|page| page["index"].as_u64().unwrap_or(u64::MAX));
    pages.into_iter().filter_map(candidate).collect()
}

fn candidate(page: &Value) -> Option<Candidate> {
    let info = &page["imageinfo"][0];
    if !IMAGE_TYPES.contains(&text(info, "mime")?) {
        return None;
    }
    let metadata = &info["extmetadata"];
    let field = |name: &str| {
        text(&metadata[name], "value")
            .map(plain_text)
            .filter(|value| !value.is_empty())
    };
    let license = field("LicenseShortName")?;
    let attribution = match field("Artist").or_else(|| field("Credit")) {
        Some(author) => format!("{author}, via Wikimedia Commons"),
        None => "via Wikimedia Commons".to_owned(),
    };
    let title = text(page, "title")?;
    Some(Candidate {
        thumb_url: text(info, "thumburl")?.to_owned(),
        store_url: None,
        page_url: text(info, "descriptionurl")?.to_owned(),
        license,
        attribution,
        source: "wikimedia",
        title: title.strip_prefix("File:").unwrap_or(title).to_owned(),
    })
}

/// `extmetadata` values are HTML fragments. Returns their text on one line.
fn plain_text(html: &str) -> String {
    let mut out = String::new();
    let mut rest = html;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let tag = &rest[start + 1..];
        // A `<` that no tag name follows is just text.
        if !tag.starts_with(|c: char| c.is_ascii_alphabetic() || c == '/' || c == '!') {
            out.push('<');
            rest = tag;
            continue;
        }
        let name: String = tag
            .trim_start_matches('/')
            .chars()
            .take_while(char::is_ascii_alphanumeric)
            .collect();
        if BREAKING_TAGS.contains(&name.to_ascii_lowercase().as_str()) {
            out.push(' ');
        }
        rest = after_tag(tag);
    }
    out.push_str(rest);
    // Entities are decoded after the tags go, so an escaped `<` stays as text.
    decode_entities(&out).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// What follows the `>` that closes a tag, skipping any `>` inside a quoted attribute value.
fn after_tag(tag: &str) -> &str {
    let mut quote = None;
    for (at, c) in tag.char_indices() {
        match quote {
            Some(open) if c == open => quote = None,
            Some(_) => {}
            None if c == '"' || c == '\'' => quote = Some(c),
            None if c == '>' => return &tag[at + 1..],
            None => {}
        }
    }
    ""
}

/// Decodes numeric references and the few named ones that author fields use; others stay as written.
fn decode_entities(escaped: &str) -> String {
    let mut parts = escaped.split('&');
    let mut out = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let decoded = part
            .split_once(';')
            .and_then(|(name, tail)| Some((entity(name)?, tail)));
        match decoded {
            Some((c, tail)) => {
                out.push(c);
                out.push_str(tail);
            }
            None => {
                out.push('&');
                out.push_str(part);
            }
        }
    }
    out
}

fn entity(name: &str) -> Option<char> {
    match name {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some(' '),
        _ => {
            let number = name.strip_prefix('#')?;
            let code = match number.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => number.parse().ok()?,
            };
            char::from_u32(code)
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const FIXTURE: &str = include_str!("../../tests/fixtures/media/commons.json");

    fn fixture() -> Value {
        serde_json::from_str(FIXTURE).expect("the fixture is JSON")
    }

    /// One page with the given `extmetadata`.
    fn page(metadata: &Value) -> Value {
        json!({"query": {"pages": [{"index": 1, "title": "File:A.png", "imageinfo": [{
            "mime": "image/png",
            "thumburl": "https://upload.wikimedia.org/thumb.png",
            "descriptionurl": "https://commons.wikimedia.org/wiki/File:A.png",
            "extmetadata": metadata,
        }]}]}})
    }

    #[test]
    fn keeps_licensed_images_in_search_rank_order() {
        let titles: Vec<String> = parse(&fixture()).into_iter().map(|found| found.title).collect();
        assert_eq!(
            titles,
            ["Red fox in snow.jpg", "Fox skull diagram.png", "Fox tracks.webp"]
        );
    }

    #[test]
    fn reads_every_field_of_a_candidate() {
        assert_eq!(
            parse(&fixture())[0],
            Candidate {
                thumb_url:
                    "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Red_fox_in_snow.jpg/1024px-Red_fox_in_snow.jpg"
                        .to_owned(),
                store_url: None,
                page_url: "https://commons.wikimedia.org/wiki/File:Red_fox_in_snow.jpg".to_owned(),
                license: "CC BY-SA 4.0".to_owned(),
                attribution: "Jane Doe & Sam Roe, via Wikimedia Commons".to_owned(),
                source: "wikimedia",
                title: "Red fox in snow.jpg".to_owned(),
            }
        );
    }

    #[test]
    fn drops_images_without_a_licence() {
        for metadata in [
            json!({}),
            json!({"Artist": {"value": "Jane"}}),
            json!({"LicenseShortName": {"value": ""}}),
            json!({"LicenseShortName": {"value": "  "}}),
            json!({"LicenseShortName": {"value": "<span></span>"}}),
        ] {
            assert_eq!(parse(&page(&metadata)), [], "{metadata}");
        }
    }

    #[test]
    fn drops_anything_that_is_not_a_jpeg_png_gif_or_webp() {
        let mut json = page(&json!({"LicenseShortName": {"value": "CC0"}}));
        for (mime, kept) in [
            ("image/jpeg", 1),
            ("image/png", 1),
            ("image/gif", 1),
            ("image/webp", 1),
            ("image/svg+xml", 0),
            ("image/tiff", 0),
            ("audio/ogg", 0),
            ("video/webm", 0),
            ("application/ogg", 0),
            ("application/pdf", 0),
        ] {
            json["query"]["pages"][0]["imageinfo"][0]["mime"] = json!(mime);
            assert_eq!(parse(&json).len(), kept, "{mime}");
        }
    }

    #[test]
    fn attribution_falls_back_to_the_credit_and_then_to_the_source_alone() {
        for (metadata, expected) in [
            (
                json!({"Artist": {"value": "<i></i>"}, "Credit": {"value": "<a href=\"x\">NASA</a>"}}),
                "NASA, via Wikimedia Commons",
            ),
            (
                json!({"Credit": {"value": "Own work"}}),
                "Own work, via Wikimedia Commons",
            ),
            (json!({}), "via Wikimedia Commons"),
        ] {
            let mut metadata = metadata;
            metadata["LicenseShortName"] = json!({"value": "CC0"});
            assert_eq!(parse(&page(&metadata))[0].attribution, expected);
        }
    }

    #[test]
    fn a_response_with_no_results_parses_to_nothing() {
        assert_eq!(parse(&json!({"batchcomplete": true})), []);
    }

    #[test]
    fn html_is_reduced_to_plain_text() {
        for (html, expected) in [
            ("Jane Doe", "Jane Doe"),
            ("<a href=\"//x\" title=\"a > b\">Jane</a>'s lab", "Jane's lab"),
            ("<p>Jane<br/>Doe</p>\n<div>Berlin</div>", "Jane Doe Berlin"),
            (
                "A &amp; B &lt;C&gt; &quot;D&quot; &#39;E&#x27;&nbsp;F",
                "A & B <C> \"D\" 'E' F",
            ),
            ("AT&T; R&D &unknown; &", "AT&T; R&D &unknown; &"),
            ("x < y <!-- note -->", "x < y"),
            ("Jane <unclosed", "Jane"),
            ("Zoë <b>Ærø</b>", "Zoë Ærø"),
        ] {
            assert_eq!(plain_text(html), expected, "{html}");
        }
    }
}
