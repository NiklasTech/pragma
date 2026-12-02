//! Lets an agent drive the project's processes: dev servers, watchers and one-off tasks like the
//! tests or the build, the same ones the user starts in the Processes view.

use serde_json::{json, Value};

fn name_only(description: &str) -> Value {
    json!({
        "type": "object",
        "properties": {
            "name": { "type": "string", "description": description }
        },
        "required": ["name"]
    })
}

pub fn definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "process_list",
            "description": "List the project's processes: the saved run configurations and the servers and tasks Pragma detects (package.json scripts, Makefile targets, pytest, Gradle and more), each with its command, whether it is a server or a task, and whether it runs now.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "process_start",
            "description": "Start a process from process_list by name; the processes it waits for start first and must be ready. It returns once it started, and the process shows in the Processes view, where the user can open its output. Follows the user's approval setting and may ask first.",
            "inputSchema": name_only("The process name as process_list shows it.")
        }),
        json!({
            "name": "process_stop",
            "description": "Stop a running process and everything it started. Follows the user's approval setting and may ask first.",
            "inputSchema": name_only("The process name as process_list shows it.")
        }),
        json!({
            "name": "process_restart",
            "description": "Stop a running process and start it again, for example a dev server after a change it does not pick up. Follows the user's approval setting and may ask first.",
            "inputSchema": name_only("The process name as process_list shows it.")
        }),
        json!({
            "name": "process_output",
            "description": "Read the end of a process's output as plain text, for example to see whether the dev server crashed after a change. Optionally only the lines that contain a text.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "The process name as process_list shows it." },
                    "lines": { "type": "integer", "minimum": 1, "maximum": 500, "description": "How many of the last lines to return, 100 by default." },
                    "contains": { "type": "string", "description": "Only return lines that contain this text (case-insensitive)." }
                },
                "required": ["name"]
            }
        }),
        json!({
            "name": "process_run_task",
            "description": "Run a task such as the tests, the build or the linter and wait until it ends; returns its exit code and the end of its output. Follows the user's approval setting and may ask first.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "The task name as process_list shows it." },
                    "timeout_seconds": { "type": "integer", "minimum": 1, "maximum": 840, "description": "How long to wait, 600 seconds by default. The task keeps running after a timeout." }
                },
                "required": ["name"]
            }
        }),
        json!({
            "name": "process_add",
            "description": "Save a new process in the project's .pragma/run.json so the user and agents can start it later. Asks the user first unless all agent actions are approved automatically.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "A short, unique name." },
                    "command": { "type": "string", "description": "The command line, run in the user's shell." },
                    "folder": { "type": "string", "description": "A subfolder of the project to run in, e.g. apps/web; the project folder by default." },
                    "kind": { "type": "string", "enum": ["server", "task"], "description": "server keeps running, task runs once; server by default." }
                },
                "required": ["name", "command"]
            }
        }),
    ]
}
