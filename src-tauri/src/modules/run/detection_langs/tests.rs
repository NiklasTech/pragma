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

fn commands(dir: &tempfile::TempDir) -> Vec<(String, String, Option<RunKind>)> {
    detect_language_suggestions(dir.path().to_str().unwrap())
        .into_iter()
        .map(|c| (c.name, c.command, c.kind))
        .collect()
}

fn c(name: &str, command: &str, kind: RunKind) -> (String, String, Option<RunKind>) {
    (name.into(), command.into(), Some(kind))
}

#[test]
fn uv_projects_run_their_scripts_and_pytest_through_uv() {
    let dir = project(&[
        ("uv.lock", ""),
        (
            "pyproject.toml",
            "[project]\nname = \"api\"\n[project.scripts]\nserve = \"api:main\"\nmigrate = \"api:migrate\"\n[tool.pytest.ini_options]\naddopts = \"-q\"\n",
        ),
    ]);
    assert_eq!(
        commands(&dir),
        [
            c("uv run serve", "uv run serve", RunKind::Server),
            c("uv run migrate", "uv run migrate", RunKind::Task),
            c("pytest", "uv run pytest", RunKind::Task),
        ]
    );
}

#[test]
fn poetry_pdm_and_hatch_scripts_use_their_tool() {
    let dir = project(&[(
        "pyproject.toml",
        "[tool.poetry]\nname = \"x\"\n[tool.poetry.scripts]\ndev = \"x:dev\"\n[tool.pdm.scripts]\n_ = { env_file = \".env\" }\nlint = \"ruff check\"\n[tool.hatch.envs.default.scripts]\ntest = \"pytest\"\n",
    )]);
    assert_eq!(
        commands(&dir),
        [
            c("poetry run dev", "poetry run dev", RunKind::Server),
            c("pdm run lint", "pdm run lint", RunKind::Task),
            c("hatch run test", "hatch run test", RunKind::Task),
        ]
    );
}

#[test]
fn tox_and_nox_are_offered() {
    let dir = project(&[("tox.ini", "[tox]\n"), ("noxfile.py", "")]);
    assert_eq!(
        commands(&dir),
        [
            c("tox", "tox", RunKind::Task),
            c("nox", "nox", RunKind::Task)
        ]
    );
}

#[cfg(unix)]
#[test]
fn gradle_uses_its_wrapper_and_finds_spring_boot() {
    let dir = project(&[
        ("gradlew", "#!/bin/sh"),
        (
            "build.gradle.kts",
            "plugins { id(\"org.springframework.boot\") version \"3.4.0\" }",
        ),
    ]);
    assert_eq!(
        commands(&dir),
        [
            c("gradle bootRun", "./gradlew bootRun", RunKind::Server),
            c("gradle build", "./gradlew build", RunKind::Task),
            c("gradle test", "./gradlew test", RunKind::Task),
        ]
    );
}

#[test]
fn maven_without_wrapper_uses_mvn() {
    let dir = project(&[(
        "pom.xml",
        "<project><build><plugins><plugin><artifactId>spring-boot-maven-plugin</artifactId></plugin></plugins></build></project>",
    )]);
    assert_eq!(
        commands(&dir),
        [
            c(
                "mvn spring-boot:run",
                "mvn spring-boot:run",
                RunKind::Server
            ),
            c("mvn test", "mvn test", RunKind::Task),
            c("mvn package", "mvn package", RunKind::Task),
        ]
    );
}

#[test]
fn dotnet_runs_a_project_and_builds_a_solution() {
    let project_dir = project(&[("Api.csproj", "<Project/>")]);
    assert_eq!(
        commands(&project_dir),
        [
            c("dotnet watch", "dotnet watch", RunKind::Server),
            c("dotnet run", "dotnet run", RunKind::Server),
            c("dotnet build", "dotnet build", RunKind::Task),
            c("dotnet test", "dotnet test", RunKind::Task),
        ]
    );
    let solution_dir = project(&[("App.sln", "")]);
    assert_eq!(
        commands(&solution_dir),
        [
            c("dotnet build", "dotnet build", RunKind::Task),
            c("dotnet test", "dotnet test", RunKind::Task),
        ]
    );
}

#[test]
fn rails_apps_get_server_tests_and_rake() {
    let dir = project(&[
        ("Gemfile", "source 'https://rubygems.org'"),
        ("bin/dev", ""),
        ("bin/rails", ""),
        ("Rakefile", ""),
    ]);
    assert_eq!(
        commands(&dir),
        [
            c("bin/dev", "bin/dev", RunKind::Server),
            c("rails server", "bin/rails server", RunKind::Server),
            c("rails test", "bin/rails test", RunKind::Task),
            c("rake", "bundle exec rake", RunKind::Task),
        ]
    );
}

#[test]
fn laravel_and_composer_scripts_without_event_hooks() {
    let dir = project(&[
        ("artisan", "<?php"),
        (
            "composer.json",
            r#"{"scripts": {"post-autoload-dump": "x", "pre-install-cmd": "y", "test": "phpunit", "dev": "composer run serve"}}"#,
        ),
    ]);
    assert_eq!(
        commands(&dir),
        [
            c("artisan serve", "php artisan serve", RunKind::Server),
            c("artisan test", "php artisan test", RunKind::Task),
            c("composer test", "composer run test", RunKind::Task),
            c("composer dev", "composer run dev", RunKind::Server),
        ]
    );
}

#[test]
fn taskfile_tasks_and_procfile_processes() {
    let dir = project(&[
        (
            "Taskfile.yml",
            "version: '3'\nvars:\n  NAME: app\ntasks:\n  build:\n    cmds:\n      - go build\n  serve:\n    cmds:\n      - go run .\n",
        ),
        ("Procfile", "web: bundle exec puma -C config/puma.rb\n# comment\nworker: bundle exec sidekiq\n"),
    ]);
    assert_eq!(
        commands(&dir),
        [
            c("task build", "task build", RunKind::Task),
            c("task serve", "task serve", RunKind::Server),
            c(
                "Procfile web",
                "bundle exec puma -C config/puma.rb",
                RunKind::Server
            ),
            c("Procfile worker", "bundle exec sidekiq", RunKind::Server),
        ]
    );
}

#[test]
fn an_empty_folder_offers_nothing() {
    let dir = project(&[]);
    assert!(commands(&dir).is_empty());
}
