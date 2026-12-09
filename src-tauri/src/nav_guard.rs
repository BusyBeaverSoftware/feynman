//! Denies every navigation that leaves the app. CSP does not cover a frame navigating itself, so
//! without this a lab sandbox could reach the network by loading an outside URL (DEC-41).
//!
//! The one exception is the privacy-enhanced YouTube player, `https://www.youtube-nocookie.com/embed/`,
//! used by video blocks. The guard cannot tell which frame navigates, so a lab sandbox could also
//! navigate there. That bounded leak (a path of about 11 characters) is accepted in spec.md (DEC-41).

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Runtime, Url};

/// Whether the webview may navigate to `url`. `dev_url` is the dev server, in debug builds only.
pub fn is_allowed(url: &Url, dev_url: Option<&Url>) -> bool {
    match url.scheme() {
        "about" => matches!(url.as_str(), "about:srcdoc" | "about:blank"),
        "tauri" => url.host_str() == Some("localhost") && url.port().is_none(),
        "https" if is_youtube_embed(url) => true,
        scheme => dev_url.is_some_and(|dev| {
            scheme == dev.scheme()
                && url.host_str() == dev.host_str()
                && url.port_or_known_default() == dev.port_or_known_default()
        }),
    }
}

/// The privacy-enhanced YouTube player: exact host, default port, no userinfo, path under `/embed/`.
fn is_youtube_embed(url: &Url) -> bool {
    url.host_str() == Some("www.youtube-nocookie.com")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.path().starts_with("/embed/")
}

/// The plugin that applies [`is_allowed`] to every navigation, in any frame.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("nav-guard")
        .on_navigation(|webview, url| {
            #[cfg(debug_assertions)]
            let dev_url = tauri::Manager::config(webview).build.dev_url.as_ref();
            // A release binary never allows any http origin.
            #[cfg(not(debug_assertions))]
            let dev_url = {
                let _ = webview;
                None
            };

            let allowed = is_allowed(url, dev_url);
            if !allowed {
                eprintln!("feynman: navigation denied {url}");
            }
            allowed
        })
        .build()
}

#[cfg(test)]
mod tests {
    use tauri::Url;

    use super::is_allowed;

    const DEV: Option<&str> = Some("http://localhost:1420");

    fn parse(url: &str) -> Url {
        Url::parse(url).expect("test URL is valid")
    }

    #[test]
    fn only_the_app_origin_and_blank_documents_are_allowed() {
        let cases = [
            ("tauri://localhost/", None, true),
            ("tauri://localhost/index.html#/x", None, true),
            ("about:srcdoc", None, true),
            ("about:blank", None, true),
            ("http://localhost:1420/src/main.tsx", DEV, true),
            ("tauri://localhost.evil/", DEV, false),
            ("http://localhost:1421/", DEV, false),
            ("https://localhost/", DEV, false),
            ("https://example.com/", DEV, false),
            ("http://127.0.0.1/self-nav", DEV, false),
            ("file:///etc/passwd", DEV, false),
            ("data:text/html,x", DEV, false),
            ("blob:tauri://localhost/abc", DEV, false),
            ("javascript:alert(1)", DEV, false),
            ("about:srcdoc2", DEV, false),
            ("http://localhost:1420/", None, false),
            ("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", None, true),
            ("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0", DEV, true),
            ("https://www.youtube-nocookie.com/", DEV, false),
            ("https://www.youtube-nocookie.com/watch?v=x", DEV, false),
            ("https://www.youtube-nocookie.com/embedx/x", DEV, false),
            ("https://youtube-nocookie.com/embed/x", DEV, false),
            ("https://www.youtube.com/embed/x", DEV, false),
            ("http://www.youtube-nocookie.com/embed/x", DEV, false),
            ("https://www.youtube-nocookie.com:444/embed/x", DEV, false),
            // The default port is dropped by the parser, so this is the same URL as one with no port.
            ("https://www.youtube-nocookie.com:443/embed/x", DEV, true),
            ("https://www.youtube-nocookie.com.evil.com/embed/x", DEV, false),
            ("https://user@www.youtube-nocookie.com/embed/x", DEV, false),
            ("https://user:pw@www.youtube-nocookie.com/embed/x", DEV, false),
        ];
        for (url, dev_url, expected) in cases {
            let dev_url = dev_url.map(parse);
            assert_eq!(
                is_allowed(&parse(url), dev_url.as_ref()),
                expected,
                "{url} with dev URL {dev_url:?}"
            );
        }
    }
}
