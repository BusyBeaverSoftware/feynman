//! Image search on Openverse.

use serde_json::Value;

use super::http::MediaHttp;
use super::{text, Candidate, MediaError};

pub async fn search(http: &MediaHttp, query: &str) -> Result<Vec<Candidate>, MediaError> {
    let url = format!("{}/v1/images/", http.openverse_base);
    let params = [
        ("q", query),
        ("license_type", "commercial,modification"),
        // PLACEHOLDER (DECISIONS.md #24).
        ("page_size", "10"),
    ];
    Ok(parse(&http.get_json(&url, &params).await?))
}

/// The licensed images in a response, in the API's order.
pub fn parse(json: &Value) -> Vec<Candidate> {
    json["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(candidate)
        .collect()
}

fn candidate(result: &Value) -> Option<Candidate> {
    let license = license_name(text(result, "license")?, text(result, "license_version"));
    let url = text(result, "url")?;
    let thumbnail = text(result, "thumbnail").filter(|&thumbnail| thumbnail != url);
    let provider = text(result, "provider").unwrap_or("Openverse");
    let attribution = match text(result, "creator") {
        Some(creator) => format!("{creator}, via {provider}"),
        None => format!("via {provider}"),
    };
    Some(Candidate {
        thumb_url: thumbnail.unwrap_or(url).to_owned(),
        store_url: thumbnail.map(|_| url.to_owned()),
        page_url: text(result, "foreign_landing_url")?.to_owned(),
        license,
        attribution,
        source: "openverse",
        title: text(result, "title").unwrap_or("Untitled").to_owned(),
    })
}

/// The name of a licence slug, for example `by-sa` and `4.0` give "CC BY-SA 4.0".
fn license_name(license: &str, version: Option<&str>) -> String {
    if matches!(license, "pdm" | "cc0") {
        return "Public domain".to_owned();
    }
    let name = format!("CC {}", license.to_ascii_uppercase());
    match version {
        Some(version) => format!("{name} {version}"),
        None => name,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const FIXTURE: &str = include_str!("../../tests/fixtures/media/openverse.json");

    fn fixture() -> Value {
        serde_json::from_str(FIXTURE).expect("the fixture is JSON")
    }

    #[test]
    fn reads_every_field_of_a_candidate() {
        assert_eq!(
            parse(&fixture())[0],
            Candidate {
                thumb_url: "https://api.openverse.org/v1/images/11111111-1111-1111-1111-111111111111/thumb/".to_owned(),
                store_url: Some("https://live.staticflickr.com/1/fox_b.jpg".to_owned()),
                page_url: "https://www.flickr.com/photos/example/1".to_owned(),
                license: "CC BY-SA 2.0".to_owned(),
                attribution: "Alex Poe, via flickr".to_owned(),
                source: "openverse",
                title: "Fox at dusk".to_owned(),
            }
        );
    }

    #[test]
    fn drops_results_without_a_licence() {
        let titles: Vec<String> = parse(&fixture()).into_iter().map(|found| found.title).collect();
        assert_eq!(titles, ["Fox at dusk", "Museum fox"]);

        let mut json = fixture();
        for license in [json!(null), json!(""), json!("  ")] {
            for result in json["results"].as_array_mut().expect("results") {
                result["license"] = license.clone();
            }
            assert_eq!(parse(&json), [], "{license}");
        }
    }

    #[test]
    fn a_result_with_no_thumbnail_or_creator_still_parses() {
        let found = &parse(&fixture())[1];
        assert_eq!(found.thumb_url, "https://images.example.org/museum-fox.jpg");
        assert_eq!(found.store_url, None);
        assert_eq!(found.attribution, "via rawpixel");
        assert_eq!(found.license, "Public domain");
    }

    #[test]
    fn licences_are_named_from_the_slug_and_version() {
        for (license, version, expected) in [
            ("by", Some("4.0"), "CC BY 4.0"),
            ("by-sa", Some("4.0"), "CC BY-SA 4.0"),
            ("by", None, "CC BY"),
            ("cc0", Some("1.0"), "Public domain"),
            ("pdm", Some("1.0"), "Public domain"),
        ] {
            assert_eq!(license_name(license, version), expected);
        }
    }

    #[test]
    fn a_response_with_no_results_parses_to_nothing() {
        assert_eq!(parse(&json!({"result_count": 0, "results": []})), []);
    }
}
