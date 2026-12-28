//! The built-in shortcut a button an agent put under its message may take
//! on this computer (the web app's UI blocks, components/ui-blocks): open a
//! web link in the default browser. A person always clicks first; agents
//! can't call this.
//!
//! Everything else a button does on the computer ("lock my screen", "join
//! the office Wi-Fi") is one general action: a command the agent wrote,
//! checked and run by the local runtime after the person's yes
//! (packages/backend computerActions.ts, packages/runtime local/computer.ts).
//! Files and folders open through `open_path` / `reveal_path` (files.rs),
//! inside the agents' workspaces only.

/// A web link to open: http or https, nothing else.
fn web_url(raw: &str) -> Result<url::Url, String> {
    let parsed = url::Url::parse(raw.trim()).map_err(|_| "That isn't a web link.".to_string())?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        _ => Err("Only web links (http or https) open from a button.".to_string()),
    }
}

/// Opens a web link in the default browser.
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let link = web_url(&url)?;
    tauri_plugin_opener::open_url(link.as_str(), None::<&str>).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_links_open() {
        assert!(web_url("https://example.com/a?b=1").is_ok());
        assert!(web_url("http://localhost:3000").is_ok());
        assert!(web_url("file:///etc/passwd").is_err());
        assert!(web_url("javascript:alert(1)").is_err());
        assert!(web_url("not a url").is_err());
    }
}
