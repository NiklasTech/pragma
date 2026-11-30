use super::*;

fn project(files: &[(&str, &str)]) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    for (path, content) in files {
        let path = dir.path().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, content).unwrap();
    }
    dir
}

fn summary(configs: &[RunConfig]) -> Vec<(String, String, Option<String>, Option<RunKind>)> {
    configs
        .iter()
        .map(|c| (c.name.clone(), c.command.clone(), c.cwd.clone(), c.kind))
        .collect()
}

fn s(
    name: &str,
    command: &str,
    cwd: Option<&str>,
    kind: RunKind,
) -> (String, String, Option<String>, Option<RunKind>) {
    (
        name.into(),
        command.into(),
        cwd.map(str::to_string),
        Some(kind),
    )
}

#[test]
fn every_script_is_offered_servers_first_without_lifecycle_hooks() {
    let dir = project(&[
        ("pnpm-lock.yaml", ""),
        (
            "package.json",
            r#"{"scripts": {
                "build": "tsc", "prebuild": "rm -rf dist", "test": "node --test",
                "dev": "vite", "postinstall": "patch", "storybook": "storybook dev",
                "lint": "eslint ."
            }}"#,
        ),
    ]);

    let configs = detect_js_suggestions(dir.path().to_str().unwrap());

    assert_eq!(
        summary(&configs),
        [
            s("dev", "pnpm run dev", None, RunKind::Server),
            s("storybook", "pnpm run storybook", None, RunKind::Server),
            s("build", "pnpm run build", None, RunKind::Task),
            s("test", "pnpm run test", None, RunKind::Task),
            s("lint", "pnpm run lint", None, RunKind::Task),
        ]
    );
    assert!(configs
        .iter()
        .all(|c| c.detect.as_deref() == Some("package.json")));
}

#[test]
fn npm_workspace_packages_run_in_their_own_folder() {
    let dir = project(&[
        (
            "package.json",
            r#"{"workspaces": ["apps/*", "packages/ui"], "scripts": {"test": "turbo test"}}"#,
        ),
        (
            "apps/web/package.json",
            r#"{"name": "web", "scripts": {"dev": "next dev"}}"#,
        ),
        (
            "apps/docs/package.json",
            r#"{"scripts": {"build": "astro build"}}"#,
        ),
        ("apps/notes/README.md", "no package"),
        (
            "packages/ui/package.json",
            r#"{"name": "@acme/ui", "scripts": {"test": "vitest"}}"#,
        ),
    ]);

    let configs = detect_js_suggestions(dir.path().to_str().unwrap());

    assert_eq!(
        summary(&configs),
        [
            s("test", "npm run test", None, RunKind::Task),
            s(
                "apps/docs: build",
                "npm run build",
                Some("${workspaceRoot}/apps/docs"),
                RunKind::Task
            ),
            s(
                "web: dev",
                "npm run dev",
                Some("${workspaceRoot}/apps/web"),
                RunKind::Server
            ),
            s(
                "@acme/ui: test",
                "npm run test",
                Some("${workspaceRoot}/packages/ui"),
                RunKind::Task
            ),
        ]
    );
    assert_eq!(configs[2].detect.as_deref(), Some("apps/web/package.json"));
}

#[test]
fn pnpm_workspace_yaml_lists_the_packages() {
    let dir = project(&[
        ("pnpm-lock.yaml", ""),
        ("package.json", r#"{"name": "root"}"#),
        (
            "pnpm-workspace.yaml",
            "packages:\n  - 'apps/*'\n  - \"!apps/legacy\" # old\ncatalog:\n  react: ^19\n",
        ),
        (
            "apps/api/package.json",
            r#"{"name": "api", "scripts": {"start": "node server.js"}}"#,
        ),
    ]);

    let configs = detect_js_suggestions(dir.path().to_str().unwrap());

    assert_eq!(
        summary(&configs),
        [s(
            "api: start",
            "pnpm run start",
            Some("${workspaceRoot}/apps/api"),
            RunKind::Server
        )]
    );
}

#[test]
fn deno_tasks_come_from_deno_jsonc_with_comments() {
    let dir = project(&[(
        "deno.jsonc",
        "{\n  // tasks\n  \"tasks\": { \"test\": \"deno test\", /* the server */ \"dev\": \"deno run -A --watch=static/ main.ts\" },\n  \"imports\": { \"url\": \"https://x.dev/a//b\" }\n}",
    )]);

    let configs = detect_js_suggestions(dir.path().to_str().unwrap());

    assert_eq!(
        summary(&configs),
        [
            s("deno dev", "deno task dev", None, RunKind::Server),
            s("deno test", "deno task test", None, RunKind::Task),
        ]
    );
}

#[test]
fn a_project_without_scripts_offers_nothing() {
    let dir = project(&[("package.json", r#"{"name": "lib"}"#)]);
    assert!(detect_js_suggestions(dir.path().to_str().unwrap()).is_empty());
}
