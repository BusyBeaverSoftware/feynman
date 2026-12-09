//! The image candidates for one request: Commons first, Openverse when Commons has too few.

use std::collections::HashSet;

use super::http::MediaHttp;
use super::{openverse, wikimedia, Candidate, MediaError};

/// With fewer usable Commons results than this, Openverse is asked too.
const ENOUGH_FROM_COMMONS: usize = 3;
/// Spec: "Up to 4 candidate thumbnails".
const MAX_CANDIDATES: usize = 4;
const COMMONS_FILES: &str = "https://upload.wikimedia.org/wikipedia/commons/";

/// Up to four licensed images for `query`, Commons results first. A Commons failure is returned at
/// once; an Openverse failure only when there is nothing else to return.
pub async fn candidates(http: &MediaHttp, query: &str) -> Result<Vec<Candidate>, MediaError> {
    let mut found = unique(wikimedia::search(http, query).await?);
    if found.len() < ENOUGH_FROM_COMMONS {
        match openverse::search(http, query).await {
            Ok(more) => {
                found.extend(more);
                found = unique(found);
            }
            Err(error) if found.is_empty() => return Err(error),
            Err(_) => {}
        }
    }
    found.truncate(MAX_CANDIDATES);
    Ok(found)
}

/// Keeps the first candidate for each image file.
fn unique(mut found: Vec<Candidate>) -> Vec<Candidate> {
    let mut seen = HashSet::new();
    found.retain(|candidate| {
        let url = candidate.store_url.as_ref().unwrap_or(&candidate.thumb_url);
        seen.insert(file_key(url).to_owned())
    });
    found
}

/// Openverse indexes Commons too, and lists the original file, `…/commons/a/ab/Name.jpg`, where
/// Commons gave a resized one, `…/commons/thumb/a/ab/Name.jpg/1024px-Name.jpg`. Both have the key
/// `a/ab/Name.jpg`. Any other URL is its own key.
fn file_key(url: &str) -> &str {
    let Some(path) = url.strip_prefix(COMMONS_FILES) else {
        return url;
    };
    let path = path.split_once('?').map_or(path, |(path, _)| path);
    path.strip_prefix("thumb/")
        .and_then(|resized| resized.rsplit_once('/'))
        .map_or(path, |(original, _)| original)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use serde_json::{json, Value};
    use wiremock::matchers::{header, method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const OPENVERSE: &str = include_str!("../../tests/fixtures/media/openverse.json");
    const COMMONS_PATH: &str = "/w/api.php";
    const OPENVERSE_PATH: &str = "/v1/images/";

    fn commons_file(n: usize) -> String {
        format!("{COMMONS_FILES}a/ab/{n}.jpg")
    }

    /// A Commons response with `count` usable images.
    fn commons(count: usize) -> Value {
        let pages: Vec<Value> = (0..count)
            .map(|n| {
                json!({"index": n + 1, "title": format!("File:{n}.jpg"), "imageinfo": [{
                    "mime": "image/jpeg",
                    "thumburl": format!("{COMMONS_FILES}thumb/a/ab/{n}.jpg/1024px-{n}.jpg"),
                    "descriptionurl": format!("https://commons.wikimedia.org/wiki/File:{n}.jpg"),
                    "extmetadata": {"LicenseShortName": {"value": "CC0"}},
                }]})
            })
            .collect();
        json!({"query": {"pages": pages}})
    }

    /// An Openverse response with one licensed result per URL.
    fn openverse_results(urls: &[String]) -> Value {
        let results: Vec<Value> = urls
            .iter()
            .map(|url| json!({"url": url, "license": "by", "foreign_landing_url": "https://example.org"}))
            .collect();
        json!({ "results": results })
    }

    fn ok(body: &Value) -> ResponseTemplate {
        ResponseTemplate::new(200).set_body_json(body)
    }

    fn failure() -> ResponseTemplate {
        ResponseTemplate::new(500)
    }

    async fn mount(server: &MockServer, at: &str, response: ResponseTemplate, calls: u64) {
        Mock::given(method("GET"))
            .and(path(at))
            .respond_with(response)
            .expect(calls)
            .mount(server)
            .await;
    }

    fn http(server: &MockServer) -> MediaHttp {
        MediaHttp::with_base_urls(server.uri(), server.uri())
    }

    async fn search(server: &MockServer) -> Result<Vec<Candidate>, MediaError> {
        candidates(&http(server), "red fox").await
    }

    fn sources(found: &[Candidate]) -> Vec<&str> {
        found.iter().map(|candidate| candidate.source).collect()
    }

    #[tokio::test]
    async fn three_commons_candidates_do_not_call_openverse() {
        let server = MockServer::start().await;
        mount(&server, COMMONS_PATH, ok(&commons(3)), 1).await;
        mount(&server, OPENVERSE_PATH, failure(), 0).await;

        let found = search(&server).await.expect("found");

        assert_eq!(sources(&found), ["wikimedia"; 3]);
    }

    #[tokio::test]
    async fn two_commons_candidates_add_openverse_after_them() {
        let server = MockServer::start().await;
        let openverse: Value = serde_json::from_str(OPENVERSE).expect("the fixture is JSON");
        mount(&server, COMMONS_PATH, ok(&commons(2)), 1).await;
        mount(&server, OPENVERSE_PATH, ok(&openverse), 1).await;

        let found = search(&server).await.expect("found");

        assert_eq!(sources(&found), ["wikimedia", "wikimedia", "openverse", "openverse"]);
    }

    #[tokio::test]
    async fn unusable_commons_results_do_not_count_towards_three() {
        let server = MockServer::start().await;
        let mut body = commons(3);
        body["query"]["pages"][0]["imageinfo"][0]["mime"] = json!("application/pdf");
        mount(&server, COMMONS_PATH, ok(&body), 1).await;
        mount(&server, OPENVERSE_PATH, ok(&openverse_results(&[])), 1).await;

        assert_eq!(search(&server).await.expect("found").len(), 2);
    }

    #[tokio::test]
    async fn the_list_is_capped_at_four() {
        let server = MockServer::start().await;
        mount(&server, COMMONS_PATH, ok(&commons(7)), 1).await;

        let found = search(&server).await.expect("found");

        let titles: Vec<&str> = found.iter().map(|candidate| candidate.title.as_str()).collect();
        assert_eq!(titles, ["0.jpg", "1.jpg", "2.jpg", "3.jpg"]);
    }

    #[tokio::test]
    async fn the_same_file_is_listed_once() {
        let server = MockServer::start().await;
        let other = "https://example.org/other.jpg".to_owned();
        mount(&server, COMMONS_PATH, ok(&commons(2)), 1).await;
        // The original of a Commons result, then the same outside URL twice.
        let urls = [commons_file(1), other.clone(), other.clone()];
        mount(&server, OPENVERSE_PATH, ok(&openverse_results(&urls)), 1).await;

        let found = search(&server).await.expect("found");

        assert_eq!(sources(&found), ["wikimedia", "wikimedia", "openverse"]);
        assert_eq!(found[2].thumb_url, other);
    }

    #[test]
    fn a_resized_commons_file_has_the_key_of_its_original() {
        let original = commons_file(1);
        for url in [
            original.clone(),
            format!("{COMMONS_FILES}thumb/a/ab/1.jpg/1024px-1.jpg"),
            format!("{COMMONS_FILES}thumb/a/ab/1.jpg/1024px-1.jpg?utm_source=api"),
        ] {
            assert_eq!(file_key(&url), "a/ab/1.jpg", "{url}");
        }
        let elsewhere = "https://example.org/photo?id=1";
        assert_eq!(file_key(elsewhere), elsewhere);
    }

    #[tokio::test]
    async fn both_sources_get_the_documented_request() {
        let server = MockServer::start().await;
        let agent = concat!(
            "Feynman/",
            env!("CARGO_PKG_VERSION"),
            " (personal learning app; +https://github.com/BusyBeaverSoftware/feynman)"
        );
        let mut commons_mock = Mock::given(method("GET"))
            .and(path(COMMONS_PATH))
            .and(header("user-agent", agent));
        for (name, value) in [
            ("action", "query"),
            ("generator", "search"),
            ("gsrnamespace", "6"),
            ("gsrsearch", "red fox"),
            ("gsrlimit", "10"),
            ("prop", "imageinfo"),
            ("iiprop", "url|extmetadata|mime"),
            ("iiurlwidth", "1024"),
            ("format", "json"),
            ("formatversion", "2"),
        ] {
            commons_mock = commons_mock.and(query_param(name, value));
        }
        commons_mock
            .respond_with(ok(&commons(0)))
            .expect(1)
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path(OPENVERSE_PATH))
            .and(header("user-agent", agent))
            .and(query_param("q", "red fox"))
            .and(query_param("license_type", "commercial,modification"))
            .and(query_param("page_size", "10"))
            .respond_with(ok(&openverse_results(&[])))
            .expect(1)
            .mount(&server)
            .await;

        assert_eq!(search(&server).await.expect("answered"), []);
    }

    #[tokio::test]
    async fn a_commons_error_is_a_network_error() {
        for response in [failure(), ResponseTemplate::new(200).set_body_string("<html>")] {
            let server = MockServer::start().await;
            mount(&server, COMMONS_PATH, response, 1).await;
            mount(&server, OPENVERSE_PATH, ok(&openverse_results(&[])), 0).await;

            assert!(matches!(search(&server).await, Err(MediaError::Network(_))));
        }
    }

    #[tokio::test]
    async fn a_timeout_is_a_network_error() {
        let server = MockServer::start().await;
        let slow = ok(&commons(3)).set_delay(Duration::from_secs(30));
        mount(&server, COMMONS_PATH, slow, 1).await;
        let http = http(&server).with_timeout(Duration::from_millis(100));

        let result = candidates(&http, "red fox").await;

        assert!(matches!(result, Err(MediaError::Network(_))));
    }

    #[tokio::test]
    async fn an_openverse_error_is_fatal_when_commons_found_nothing() {
        let server = MockServer::start().await;
        mount(&server, COMMONS_PATH, ok(&commons(0)), 1).await;
        mount(&server, OPENVERSE_PATH, failure(), 1).await;

        assert!(matches!(search(&server).await, Err(MediaError::Network(_))));
    }

    #[tokio::test]
    async fn an_openverse_error_is_ignored_when_commons_found_something() {
        let server = MockServer::start().await;
        mount(&server, COMMONS_PATH, ok(&commons(1)), 1).await;
        mount(&server, OPENVERSE_PATH, failure(), 1).await;

        let found = search(&server).await.expect("the Commons result");

        assert_eq!(sources(&found), ["wikimedia"]);
    }
}
