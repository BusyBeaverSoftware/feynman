//! Denies every navigation that leaves the app. CSP does not cover a frame navigating itself, so
//! without this a lab sandbox could reach the network by loading an outside URL (DEC-41).

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Runtime, Url};

/// Whether the webview may navigate to `url`. `dev_url` is the dev server, in debug builds only.
pub fn is_allowed(url: &Url, dev_url: Option<&Url>) -> bool {
    match url.scheme() {
        "about" => matches!(url.as_str(), "about:srcdoc" | "about:blank"),
        "tauri" => url.host_str() == Some("localhost") && url.port().is_none(),
        scheme => dev_url.is_some_and(|dev| {
            scheme == dev.scheme()
                && url.host_str() == dev.host_str()
                && url.port_or_known_default() == dev.port_or_known_default()
        }),
    }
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
