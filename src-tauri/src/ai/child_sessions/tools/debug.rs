//! Lets an agent debug the project like the user does in the Debug view: breakpoints, starting a
//! session, stepping, the call stack, variables and evaluating expressions.

use serde_json::{json, Value};

pub fn definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "debug_state",
            "description": "Show the debug session: whether one runs, why and where it is paused, the call stack, the local variables of the selected frame (an expandable value shows a ref for debug_variables), the breakpoints and the last lines of the debug console. When several sessions run, it lists them; session picks one.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "session": { "type": "string", "description": "The debug session to use, by name, when several run; the one shown in the Debug view by default." }
                }
            }
        }),
        json!({
            "name": "debug_variables",
            "description": "Expand a variable from debug_state or an earlier debug_variables call by its ref, for example the fields of an object or the items of a list.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "ref": { "type": "integer", "minimum": 1, "description": "The ref shown next to the value." },
                    "session": { "type": "string", "description": "The debug session to use, by name, when several run; the one shown in the Debug view by default." }
                },
                "required": ["ref"]
            }
        }),
        json!({
            "name": "debug_breakpoint",
            "description": "Add or remove a breakpoint; it shows in the editor's gutter and applies to a running session at once. A condition makes it stop only when the expression is true. exceptions sets where the program stops on exceptions, with or without a file and line.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "file": { "type": "string", "description": "Path of the file, relative to the project or absolute." },
                    "line": { "type": "integer", "minimum": 1, "description": "1-based line number." },
                    "action": { "type": "string", "enum": ["add", "remove"], "description": "add by default." },
                    "condition": { "type": "string", "description": "Only stop when this expression is true." },
                    "exceptions": { "type": "string", "enum": ["none", "uncaught", "all"], "description": "Stop at no exception, at uncaught ones, or at every one thrown." }
                }
            }
        }),
        json!({
            "name": "debug_start",
            "description": "Start debugging, either a process from process_list that has a debug configuration (name), a Python, JavaScript, TypeScript, Go or Rust file (file) run with the project's virtual environment, TypeScript runner or cargo build, or one test of a test file (file and test) with the project's runner: Vitest or Jest, pytest, go test or cargo test. It runs next to sessions already running. The breakpoints apply. Follows the user's approval setting and may ask first.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "A process name as process_list shows it." },
                    "file": { "type": "string", "description": "A file to run under the debugger, relative to the project." },
                    "test": { "type": "string", "description": "The name of one test in file to debug alone, as written in its it/test call or test function." }
                }
            }
        }),
        json!({
            "name": "debug_control",
            "description": "Continue, pause, step over, step into or step out of the paused program, or stop the session. Waits up to 10 seconds for the program to pause again and returns the new state. stop follows the user's approval setting and may ask first.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["continue", "pause", "step_over", "step_in", "step_out", "stop"] },
                    "session": { "type": "string", "description": "The debug session to use, by name, when several run; the one shown in the Debug view by default." }
                },
                "required": ["action"]
            }
        }),
        json!({
            "name": "debug_evaluate",
            "description": "Evaluate an expression in the selected frame of the paused program, like the debug console. It can change the program's state. Follows the user's approval setting and may ask first.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "expression": { "type": "string", "description": "The expression, in the program's language." },
                    "session": { "type": "string", "description": "The debug session to use, by name, when several run; the one shown in the Debug view by default." }
                },
                "required": ["expression"]
            }
        }),
    ]
}
