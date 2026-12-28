//! What a button an agent put under its message may do on this computer
//! (the web app's UI blocks, components/ui-blocks): open a web link, open an
//! app, and shut down, restart or put the computer to sleep. A person always
//! clicks first, and the web app asks them to confirm the power actions
//! (naming exactly what happens); agents can't call these.
//!
//! Nothing here runs a shell or takes arguments from the agent beyond a
//! link (http/https only) or an app's name or path, each checked below.
//! Files and folders open through `open_path` / `reveal_path` (files.rs),
//! inside the agents' workspaces only.

use std::path::Path;
use std::process::Command;

const APP_NAME_MAX: usize = 120;

/// A web link to open: http or https, nothing else.
fn web_url(raw: &str) -> Result<url::Url, String> {
    let parsed = url::Url::parse(raw.trim()).map_err(|_| "That isn't a web link.".to_string())?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        _ => Err("Only web links (http or https) open from a button.".to_string()),
    }
}

/// An app named by its name ("Calculator") or its full path: letters,
/// digits, spaces and . _ - ( ) + &, or an absolute path to an app.
fn app_target(raw: &str) -> Result<String, String> {
    let app = raw.trim();
    if app.is_empty() || app.len() > APP_NAME_MAX {
        return Err("Name the app to open.".to_string());
    }
    if Path::new(app).is_absolute() {
        return if Path::new(app).exists() {
            Ok(app.to_string())
        } else {
            Err(format!("{app} isn't on this computer."))
        };
    }
    let allowed = app
        .chars()
        .all(|c| c.is_alphanumeric() || " ._-()+&".contains(c));
    if !allowed || app.starts_with('-') || app.contains("..") {
        return Err(format!("\"{app}\" isn't an app name."));
    }
    Ok(app.to_string())
}

fn spawn(mut command: Command) -> Result<(), String> {
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Couldn't do that on this computer: {error}"))
}

/// Opens a web link in the default browser.
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let link = web_url(&url)?;
    tauri_plugin_opener::open_url(link.as_str(), None::<&str>).map_err(|error| error.to_string())
}

#[cfg(target_os = "macos")]
fn app_command(app: &str) -> Command {
    let mut command = Command::new("open");
    command.arg("-a").arg(app);
    command
}

#[cfg(target_os = "windows")]
fn app_command(app: &str) -> Command {
    // `explorer` opens an .exe or a shortcut by path, a registered app by name.
    let mut command = Command::new("explorer");
    command.arg(app);
    command
}

#[cfg(all(unix, not(target_os = "macos")))]
fn app_command(app: &str) -> Command {
    if Path::new(app).is_absolute() {
        Command::new(app)
    } else {
        let mut command = Command::new("gtk-launch");
        command.arg(app);
        command
    }
}

/// Opens an app by name or path.
#[tauri::command]
pub fn open_app(app: String) -> Result<(), String> {
    let target = app_target(&app)?;
    spawn(app_command(&target))
}

#[derive(Debug, PartialEq, Eq)]
enum Power {
    Shutdown,
    Restart,
    Sleep,
}

fn power_of(raw: &str) -> Result<Power, String> {
    match raw {
        "shutdown" => Ok(Power::Shutdown),
        "restart" => Ok(Power::Restart),
        "sleep" => Ok(Power::Sleep),
        _ => Err("Unknown power action.".to_string()),
    }
}

#[cfg(target_os = "macos")]
fn power_command(power: &Power) -> Command {
    let script = match power {
        Power::Shutdown => "tell application \"System Events\" to shut down",
        Power::Restart => "tell application \"System Events\" to restart",
        Power::Sleep => "tell application \"System Events\" to sleep",
    };
    let mut command = Command::new("osascript");
    command.arg("-e").arg(script);
    command
}

#[cfg(target_os = "windows")]
fn power_command(power: &Power) -> Command {
    match power {
        Power::Shutdown => {
            let mut command = Command::new("shutdown");
            command.args(["/s", "/t", "0"]);
            command
        }
        Power::Restart => {
            let mut command = Command::new("shutdown");
            command.args(["/r", "/t", "0"]);
            command
        }
        Power::Sleep => {
            let mut command = Command::new("rundll32.exe");
            command.args(["powrprof.dll,SetSuspendState", "0,1,0"]);
            command
        }
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn power_command(power: &Power) -> Command {
    let mut command = Command::new("systemctl");
    command.arg(match power {
        Power::Shutdown => "poweroff",
        Power::Restart => "reboot",
        Power::Sleep => "suspend",
    });
    command
}

/// Shuts down, restarts or sleeps the computer (the person confirmed it).
#[tauri::command]
pub fn system_power(action: String) -> Result<(), String> {
    let power = power_of(&action)?;
    spawn(power_command(&power))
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

    #[test]
    fn app_names_are_plain() {
        assert_eq!(app_target("Calculator").unwrap(), "Calculator");
        assert_eq!(app_target(" Visual Studio Code ").unwrap(), "Visual Studio Code");
        assert!(app_target("").is_err());
        assert!(app_target("rm -rf ~; echo").is_err());
        assert!(app_target("--help").is_err());
        assert!(app_target("$(reboot)").is_err());
        assert!(app_target("/no/such/app/anywhere").is_err());
    }

    #[test]
    fn power_actions_are_known() {
        assert_eq!(power_of("shutdown").unwrap(), Power::Shutdown);
        assert_eq!(power_of("sleep").unwrap(), Power::Sleep);
        assert!(power_of("format").is_err());
    }
}
