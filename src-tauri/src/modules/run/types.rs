use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugConfig {
    pub adapter: String,
    #[serde(default)]
    pub request: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub process_id: Option<u32>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunConfig {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub command: String,
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    /// Env files relative to the process folder, loaded in order before `env`. Unset means `.env`
    /// for a detected process and none for a written one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env_files: Option<Vec<String>>,
    #[serde(default)]
    pub autostart: bool,
    #[serde(default, alias = "auto_restart")]
    pub auto_restart: bool,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub detect: Option<String>,
    #[serde(default)]
    pub debug: Option<DebugConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<RunKind>,
    /// Names of the processes that must be ready before this one starts.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub depends_on: Vec<String>,
}

impl RunConfig {
    /// The env files this process loads, with the default for a detected process.
    pub fn env_files(&self) -> Vec<String> {
        match (&self.env_files, &self.detect) {
            (Some(files), _) => files.clone(),
            (None, Some(_)) => vec![".env".to_string()],
            (None, None) => Vec::new(),
        }
    }
}

/// Whether a process keeps running (a dev server) or runs once (tests, a build).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RunKind {
    Server,
    Task,
}

impl RunKind {
    /// Guesses from a script or target name: `dev`, `start`, `serve`, `watch` and the like keep
    /// running, everything else (`test`, `build`, `lint`, ...) runs once.
    pub fn for_name(name: &str) -> Self {
        const SERVER_WORDS: [&str; 9] = [
            "dev",
            "start",
            "serve",
            "server",
            "watch",
            "preview",
            "storybook",
            "run",
            "up",
        ];
        let server = name
            .split([':', '-', '_', ' ', '/', '.'])
            .any(|word| SERVER_WORDS.contains(&word.to_ascii_lowercase().as_str()));
        if server {
            Self::Server
        } else {
            Self::Task
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
pub(super) struct RunConfigFile {
    pub(super) configurations: Vec<RunConfig>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum RunStatus {
    Running,
    Failed,
    Stopped,
}
