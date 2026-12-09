use super::*;

fn project(launch: &str) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join(".vscode")).unwrap();
    std::fs::write(dir.path().join(".vscode").join("launch.json"), launch).unwrap();
    dir
}

fn entries(dir: &tempfile::TempDir, file: Option<&str>) -> Vec<LaunchEntry> {
    launch_entries(dir.path().to_str().unwrap(), file)
}

fn root(dir: &tempfile::TempDir) -> String {
    dir.path().to_string_lossy().to_string()
}

#[test]
fn turns_node_and_python_configurations_into_debug_commands() {
    let dir = project(
        r#"{
        // comments and trailing commas as VS Code allows them
        "version": "0.2.0",
        "configurations": [
            {
                "type": "node",
                "request": "launch",
                "name": "API",
                "program": "${workspaceFolder}/src/server.js",
                "args": ["--port", "4000"],
                "cwd": "${workspaceFolder}/src",
                "env": { "NODE_ENV": "development" },
                "envFile": "${workspaceFolder}/.env.dev",
                "preLaunchTask": "npm: build",
            },
            {
                "type": "debugpy",
                "request": "launch",
                "name": "Worker",
                "module": "worker.main",
                "args": ["--once"],
            },
        ],
    }"#,
    );
    let root = root(&dir);
    let found = entries(&dir, None);

    let api = found[0].config.as_ref().unwrap();
    assert_eq!(
        api.command,
        format!("node {root}/src/server.js --port 4000")
    );
    assert_eq!(api.cwd.as_deref(), Some("${workspaceRoot}/src"));
    assert_eq!(api.env["NODE_ENV"], "development");
    assert_eq!(
        api.env_files.as_deref(),
        Some([format!("{root}/.env.dev")].as_slice())
    );
    assert_eq!(api.debug.as_ref().unwrap().adapter, "node");
    assert_eq!(found[0].pre_launch_task.as_deref(), Some("npm: build"));

    let worker = found[1].config.as_ref().unwrap();
    assert_eq!(worker.command, "python -m worker.main --once");
    assert_eq!(worker.debug.as_ref().unwrap().adapter, "python");
    assert_eq!(worker.env_files.as_deref(), Some([].as_slice()));
}

#[test]
fn resolves_the_file_variables_from_the_open_file() {
    let dir = project(
        r#"{ "configurations": [
        { "type": "python", "request": "launch", "name": "Current", "program": "${file}",
          "args": ["${relativeFile}", "${fileBasenameNoExtension}"] }
    ] }"#,
    );
    let file = format!("{}/pkg/job.py", root(&dir));

    let without = entries(&dir, None);
    assert!(without[0].config.is_none());
    assert_eq!(
        without[0].reason.as_deref(),
        Some("Needs a file open in the editor for ${relativeFile}.")
    );

    let with = entries(&dir, Some(&file));
    assert_eq!(
        with[0].config.as_ref().unwrap().command,
        format!("python {file} pkg/job.py job")
    );
}

#[test]
fn says_why_a_configuration_cannot_run() {
    let dir = project(
        r#"{ "configurations": [
        { "type": "chrome", "request": "launch", "name": "Browser", "url": "http://localhost" },
        { "type": "node", "request": "attach", "name": "Pick", "processId": "${command:PickProcess}" },
        { "type": "node", "request": "launch", "name": "Ask", "program": "${input:script}" },
        { "type": "lldb", "request": "launch", "name": "Cargo", "cargo": { "args": ["build"] } }
    ], "compounds": [ { "name": "Both", "configurations": ["Browser", "Pick"] } ] }"#,
    );
    let reasons: Vec<String> = entries(&dir, None)
        .into_iter()
        .map(|entry| format!("{}: {}", entry.name, entry.reason.unwrap_or_default()))
        .collect();
    assert_eq!(
        reasons,
        [
            "Browser: Pragma has no debugger for type \"chrome\".",
            "Pick: Attaching to Node by process id is not supported; use a port.",
            "Ask: Asks VS Code for ${input:script}.",
            "Cargo: Builds with cargo first; set program to the built binary.",
            "Both: Starts several sessions at once; Pragma debugs one at a time.",
        ]
    );
}

#[test]
fn attach_configurations_keep_their_target() {
    let dir = project(
        r#"{ "configurations": [
        { "type": "node", "request": "attach", "name": "Node", "address": "localhost", "port": 9230 },
        { "type": "debugpy", "request": "attach", "name": "Py", "connect": { "host": "127.0.0.1", "port": "5679" } },
        { "type": "lldb", "request": "attach", "name": "Native", "pid": 4321 }
    ] }"#,
    );
    let found = entries(&dir, None);
    let debug = |index: usize| found[index].config.as_ref().unwrap().debug.clone().unwrap();

    assert_eq!(debug(0).request.as_deref(), Some("attach"));
    assert_eq!(debug(0).port, Some(9230));
    assert_eq!(debug(1).host.as_deref(), Some("127.0.0.1"));
    assert_eq!(debug(1).port, Some(5679));
    assert_eq!(debug(2).process_id, Some(4321));
    assert_eq!(found[0].config.as_ref().unwrap().command, "");
}

#[test]
fn go_and_java_get_their_commands_and_blanks_are_quoted() {
    let dir = project(
        r#"{ "configurations": [
        { "type": "go", "request": "launch", "name": "Go", "mode": "test", "program": "./pkg/store", "args": ["-run", "TestSave"] },
        { "type": "java", "request": "launch", "name": "Java", "mainClass": "app.Main", "classPaths": ["out", "lib/a b.jar"], "vmArgs": "-Xmx1g" },
        { "type": "node", "request": "launch", "name": "Npm", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"] }
    ] }"#,
    );
    let found = entries(&dir, None);
    let command = |index: usize| found[index].config.as_ref().unwrap().command.clone();
    let separator = if cfg!(windows) { ";" } else { ":" };

    assert_eq!(command(0), "go test ./pkg/store -run TestSave");
    assert_eq!(
        command(1),
        format!("java -Xmx1g -cp \"out{separator}lib/a b.jar\" app.Main")
    );
    assert_eq!(command(2), "npm run dev");
}

#[test]
fn a_project_without_launch_json_has_no_entries() {
    let dir = tempfile::tempdir().unwrap();
    assert!(launch_entries(dir.path().to_str().unwrap(), None).is_empty());
}
