//! Finds database servers a project uses: in its `.env` files and in running containers. What is
//! found is listed without passwords; those are read again when the user connects.

use std::collections::HashMap;
use std::path::Path;

use bollard::models::ContainerSummary;
use bollard::query_parameters::ListContainersOptionsBuilder;
use percent_encoding::percent_decode_str;
use reqwest::Url;
use serde::Serialize;

use super::find::project_walk;
use super::{secret, ServerSpec, Tls};
use crate::commands::docker_endpoint;
use crate::modules::fs::validate_path;

const MAX_ENV_DEPTH: usize = 4;
const MAX_ENV_FILES: usize = 40;
const MAX_ENV_BYTES: u64 = 256 * 1024;
/// Files to copy from; their values are examples.
const TEMPLATE_ENDINGS: [&str; 5] = [".example", ".sample", ".template", ".dist", ".defaults"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ServerEngine {
    Postgres,
    MySql,
}

impl ServerEngine {
    fn port(self) -> u16 {
        match self {
            Self::Postgres => 5432,
            Self::MySql => 3306,
        }
    }

    fn default_user(self) -> &'static str {
        match self {
            Self::Postgres => "postgres",
            Self::MySql => "root",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundServer {
    /// Names the place it was found in, so it can be found again.
    pub id: String,
    /// The database or container, to show as a name.
    pub name: String,
    /// Where it was found, such as "Docker" or "apps/web/.env".
    pub source: String,
    pub engine: ServerEngine,
    pub spec: ServerSpec,
    #[serde(skip)]
    pub password: Option<String>,
}

fn spec(host: &str, port: u16, user: &str, database: &str) -> ServerSpec {
    ServerSpec {
        host: host.to_string(),
        port,
        user: user.to_string(),
        database: database.to_string(),
        tls: Tls::Prefer,
        read_only: false,
    }
}

/// Reads `NAME=value` lines with quotes, comments, `export` and references to earlier names.
fn parse_env(text: &str) -> Vec<(String, String)> {
    let mut entries: Vec<(String, String)> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        let line = line.strip_prefix("export ").unwrap_or(line);
        if line.starts_with('#') {
            continue;
        }
        let Some((name, value)) = line.split_once('=') else {
            continue;
        };
        let (name, value) = (name.trim(), value.trim());
        let valid = !name.is_empty()
            && name
                .chars()
                .all(|letter| letter.is_ascii_alphanumeric() || matches!(letter, '_' | '.' | '-'));
        if !valid {
            continue;
        }
        let value = if let Some(rest) = value.strip_prefix('\'') {
            rest.split('\'').next().unwrap_or_default().to_string()
        } else if let Some(rest) = value.strip_prefix('"') {
            expand(rest.split('"').next().unwrap_or_default(), &entries)
        } else {
            expand(
                value.split(" #").next().unwrap_or_default().trim(),
                &entries,
            )
        };
        entries.push((name.to_string(), value));
    }
    entries
}

/// Replaces `${NAME}`; names that are not known stay as they are.
fn expand(value: &str, known: &[(String, String)]) -> String {
    let mut result = String::new();
    let mut rest = value;
    while let Some(start) = rest.find("${") {
        result.push_str(&rest[..start]);
        let Some(length) = rest[start..].find('}') else {
            break;
        };
        let name = &rest[start + 2..start + length];
        match known.iter().rev().find(|(known, _)| known == name) {
            Some((_, value)) => result.push_str(value),
            None => result.push_str(&rest[start..=start + length]),
        }
        rest = &rest[start + length + 1..];
    }
    result.push_str(rest);
    result
}

fn decode(text: &str) -> String {
    percent_decode_str(text).decode_utf8_lossy().into_owned()
}

/// An address such as `postgresql+asyncpg://user:password@host:5432/name?sslmode=require`.
fn parse_url(value: &str) -> Option<(ServerEngine, ServerSpec, Option<String>)> {
    let (scheme, rest) = value.split_once("://")?;
    let engine = match scheme.split('+').next()?.to_ascii_lowercase().as_str() {
        "postgres" | "postgresql" => ServerEngine::Postgres,
        "mysql" | "mariadb" => ServerEngine::MySql,
        _ => return None,
    };
    let url = Url::parse(&format!("database://{rest}")).ok()?;
    let host = url.host_str().filter(|host| !host.is_empty())?;
    let user = decode(url.username());
    let user = if user.is_empty() {
        engine.default_user().to_string()
    } else {
        user
    };
    let mut spec = spec(
        decode(host).trim_matches(['[', ']']),
        url.port().unwrap_or(engine.port()),
        &user,
        &decode(url.path().trim_start_matches('/')),
    );
    let mode = url
        .query_pairs()
        .find(|(name, _)| matches!(name.as_ref(), "sslmode" | "ssl-mode"))
        .map(|(_, mode)| mode.to_ascii_lowercase().replace('_', "-"));
    spec.tls = match mode.as_deref() {
        Some("disable" | "disabled") => Tls::Off,
        Some("require" | "required") => Tls::Require,
        Some("verify-ca" | "verify-full" | "verify-identity") => Tls::Verify,
        _ => Tls::Prefer,
    };
    Some((engine, spec, url.password().map(decode)))
}

/// Servers described by the lines of one `.env` file: addresses under any name, and the separate
/// names of Laravel (`DB_*`) and of PostgreSQL's own tools (`PG*`).
fn servers_in_env(source: &str, entries: &[(String, String)]) -> Vec<FoundServer> {
    let found = |key: &str, engine, spec: ServerSpec, password: Option<String>| FoundServer {
        id: format!("env:{source}#{key}"),
        name: if spec.database.is_empty() {
            spec.host.clone()
        } else {
            spec.database.clone()
        },
        source: source.to_string(),
        engine,
        spec,
        password: password.filter(|password| !password.is_empty()),
    };
    let mut servers: Vec<FoundServer> = entries
        .iter()
        .filter_map(|(key, value)| {
            let (engine, spec, password) = parse_url(value)?;
            Some(found(key, engine, spec, password))
        })
        .collect();

    let values: HashMap<&str, &str> = entries
        .iter()
        .map(|(name, value)| (name.as_str(), value.as_str()))
        .collect();
    let get = |name: &str| values.get(name).copied().unwrap_or_default();
    let mut add = |engine: ServerEngine, [host, port, user, database, password]: [&str; 5]| {
        if get(host).is_empty() {
            return;
        }
        let user = Some(get(user))
            .filter(|user| !user.is_empty())
            .unwrap_or(engine.default_user());
        let port = get(port).parse().unwrap_or(engine.port());
        let spec = spec(get(host), port, user, get(database));
        servers.push(found(host, engine, spec, Some(get(password).to_string())));
    };
    let laravel = [
        "DB_HOST",
        "DB_PORT",
        "DB_USERNAME",
        "DB_DATABASE",
        "DB_PASSWORD",
    ];
    match get("DB_CONNECTION") {
        "pgsql" => add(ServerEngine::Postgres, laravel),
        "mysql" | "mariadb" => add(ServerEngine::MySql, laravel),
        _ => {}
    }
    add(
        ServerEngine::Postgres,
        ["PGHOST", "PGPORT", "PGUSER", "PGDATABASE", "PGPASSWORD"],
    );
    servers
}

fn is_env_file(name: &str) -> bool {
    (name == ".env" || name.starts_with(".env."))
        && !TEMPLATE_ENDINGS
            .iter()
            .any(|ending| name.to_ascii_lowercase().ends_with(ending))
}

fn servers_in_files(root: &Path) -> Vec<FoundServer> {
    let mut files: Vec<_> = project_walk(root, MAX_ENV_DEPTH)
        .flatten()
        .filter(|entry| entry.file_name().to_str().is_some_and(is_env_file))
        .filter(|entry| {
            entry
                .metadata()
                .is_ok_and(|data| data.is_file() && data.len() <= MAX_ENV_BYTES)
        })
        .take(MAX_ENV_FILES)
        .map(|entry| entry.into_path())
        .collect();
    files.sort();
    files
        .iter()
        .flat_map(|path| {
            let text = std::fs::read_to_string(path).unwrap_or_default();
            let source = path.strip_prefix(root).unwrap_or(path);
            servers_in_env(
                &source.to_string_lossy().replace('\\', "/"),
                &parse_env(&text),
            )
        })
        .collect()
}

/// The engine of a container, by what its image sets or is called.
fn engine_of(image: &str, env: &HashMap<String, String>) -> Option<ServerEngine> {
    let has = |prefix: &str| env.keys().any(|name| name.starts_with(prefix));
    let image = image.to_ascii_lowercase();
    let called = |names: &[&str]| names.iter().any(|name| image.contains(name));
    // The variables of the official images; tools beside a database set only some of them.
    if has("PG_MAJOR") || called(&["postgres", "postgis", "timescale", "pgvector"]) {
        Some(ServerEngine::Postgres)
    } else if has("MYSQL_MAJOR")
        || has("MARIADB_VERSION")
        || called(&["mysql", "mariadb", "percona"])
    {
        Some(ServerEngine::MySql)
    } else {
        None
    }
}

/// The login the container was set up with.
fn login(engine: ServerEngine, env: &HashMap<String, String>) -> (String, String, Option<String>) {
    let get = |names: &[&str]| {
        names
            .iter()
            .find_map(|name| env.get(*name))
            .filter(|value| !value.is_empty())
            .cloned()
    };
    match engine {
        ServerEngine::Postgres => {
            let user = get(&["POSTGRES_USER"]).unwrap_or_else(|| "postgres".into());
            let database = get(&["POSTGRES_DB"]).unwrap_or_else(|| user.clone());
            (user, database, get(&["POSTGRES_PASSWORD"]))
        }
        ServerEngine::MySql => {
            let database = get(&["MARIADB_DATABASE", "MYSQL_DATABASE"]).unwrap_or_default();
            let root = get(&["MARIADB_ROOT_PASSWORD", "MYSQL_ROOT_PASSWORD"]);
            let user = get(&["MARIADB_USER", "MYSQL_USER"]);
            match (root, user) {
                (None, Some(user)) => {
                    (user, database, get(&["MARIADB_PASSWORD", "MYSQL_PASSWORD"]))
                }
                (root, _) => ("root".into(), database, root),
            }
        }
    }
}

/// The address of a published port; containers published for every address are reached locally,
/// or where the Docker engine itself runs.
fn address(container: &ContainerSummary, port: u16, engine_host: &str) -> Option<(String, u16)> {
    let mut ports: Vec<_> = container
        .ports
        .iter()
        .flatten()
        .filter(|item| item.private_port == port)
        .filter_map(|item| Some((item.ip.clone().unwrap_or_default(), item.public_port?)))
        .collect();
    // Engines list IPv4 and IPv6 separately.
    ports.sort_by_key(|(ip, _)| ip.contains(':'));
    let (ip, public) = ports.into_iter().next()?;
    let host = match ip.as_str() {
        "" | "0.0.0.0" | "::" => engine_host.to_string(),
        _ => ip,
    };
    Some((host, public))
}

/// `tcp://build-server:2375` runs elsewhere; sockets and pipes run here.
fn host_of_engine(endpoint: &str) -> String {
    Url::parse(endpoint)
        .ok()
        .filter(|url| matches!(url.scheme(), "tcp" | "http" | "https"))
        .and_then(|url| url.host_str().map(str::to_string))
        .filter(|host| host != "localhost")
        .unwrap_or_else(|| "127.0.0.1".into())
}

async fn servers_in_docker() -> Result<Vec<FoundServer>, String> {
    let (docker, endpoint) = docker_endpoint::connect().await?;
    let options = ListContainersOptionsBuilder::default().all(false).build();
    let containers = docker
        .list_containers(Some(options))
        .await
        .map_err(|error| error.to_string())?;
    let engine_host = host_of_engine(&endpoint.host);
    let mut servers = Vec::new();
    for container in containers {
        // Only containers with such a port are asked for their environment.
        let has_port = [ServerEngine::Postgres, ServerEngine::MySql]
            .iter()
            .any(|engine| address(&container, engine.port(), &engine_host).is_some());
        let Some(id) = container.id.clone().filter(|_| has_port) else {
            continue;
        };
        let Ok(details) = docker.inspect_container(&id, None).await else {
            continue;
        };
        let env: HashMap<String, String> = details
            .config
            .and_then(|config| config.env)
            .unwrap_or_default()
            .iter()
            .filter_map(|line| line.split_once('='))
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect();
        let image = container.image.clone().unwrap_or_default();
        let Some(engine) = engine_of(&image, &env) else {
            continue;
        };
        let Some((host, port)) = address(&container, engine.port(), &engine_host) else {
            continue;
        };
        let name = container
            .names
            .iter()
            .flatten()
            .next()
            .map_or(id.as_str(), |name| name.trim_start_matches('/'))
            .to_string();
        let (user, database, password) = login(engine, &env);
        servers.push(FoundServer {
            id: format!("docker:{name}"),
            name,
            source: "Docker".into(),
            engine,
            spec: spec(&host, port, &user, &database),
            password,
        });
    }
    servers.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(servers)
}

/// The same server twice, such as a container that an `.env` file points at, is listed once. The
/// project's own file comes first, as it says which user and database the project uses.
fn once_each(servers: Vec<FoundServer>) -> Vec<FoundServer> {
    let place = |server: &FoundServer| {
        let host = match server.spec.host.as_str() {
            "localhost" | "::1" => "127.0.0.1",
            host => host,
        };
        (host.to_string(), server.spec.port)
    };
    let mut kept: Vec<FoundServer> = Vec::new();
    for server in servers {
        let is_known = kept.iter().any(|other| {
            place(other) == place(&server)
                && (server.id.starts_with("docker:")
                    || (other.spec.user == server.spec.user
                        && other.spec.database == server.spec.database))
        });
        if !is_known {
            kept.push(server);
        }
    }
    kept
}

async fn find(root: &str) -> Result<Vec<FoundServer>, String> {
    let root = validate_path(root)?.to_path_buf();
    if !root.is_dir() {
        return Err(format!("There is no folder at {}", root.display()));
    }
    let mut servers = tauri::async_runtime::spawn_blocking(move || servers_in_files(&root))
        .await
        .map_err(|error| error.to_string())?;
    // Without Docker there are simply no containers.
    servers.extend(servers_in_docker().await.unwrap_or_default());
    Ok(servers)
}

/// The servers found for a project, without their passwords.
pub async fn servers(root: &str) -> Result<Vec<FoundServer>, String> {
    find(root).await.map(once_each)
}

/// Saves the password of a found server for a connection, without showing it to the window.
pub async fn adopt_password(connection_id: &str, root: &str, found_id: &str) -> Result<(), String> {
    let server = find(root)
        .await?
        .into_iter()
        .find(|server| server.id == found_id)
        .ok_or("This server is not there any more.")?;
    match server.password {
        Some(password) => secret::set_password(connection_id, Some(&password)),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn in_env(text: &str) -> Vec<FoundServer> {
        servers_in_env(".env", &parse_env(text))
    }

    #[test]
    fn reads_addresses_under_any_name() {
        let found = in_env(
            "# DATABASE_URL=mysql://old@old/old\n\
             DB_PASS='p@ss1'\n\
             export DATABASE_URL=\"postgresql+asyncpg://ada:${DB_PASS}@db.example.com:6543/shop?sslmode=require\" # main\n\
             REDIS_URL=redis://localhost\n\
             REPLICA = mariadb://reader:a%2Fb@localhost/shop # second\n\
             DATABASE_FILE=file:./dev.db",
        );
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].id, "env:.env#DATABASE_URL");
        assert_eq!(found[0].spec.host, "db.example.com");
        assert_eq!(
            (found[0].spec.port, found[0].spec.tls),
            (6543, Tls::Require)
        );
        assert_eq!(found[0].password.as_deref(), Some("p@ss1"));
        assert_eq!(found[1].engine, ServerEngine::MySql);
        assert_eq!((found[1].spec.port, found[1].name.as_str()), (3306, "shop"));
        assert_eq!(found[1].password.as_deref(), Some("a/b"));
    }

    #[test]
    fn reads_separate_names_of_laravel_and_postgres() {
        let found = in_env("DB_CONNECTION=mysql\nDB_HOST=127.0.0.1\nDB_PORT=3307\nDB_DATABASE=laravel\nDB_USERNAME=root\nDB_PASSWORD=\n");
        assert_eq!(found.len(), 1);
        assert_eq!(
            (found[0].spec.port, found[0].name.as_str()),
            (3307, "laravel")
        );
        assert_eq!(found[0].password, None);
        let found = in_env("PGHOST=localhost\nPGDATABASE=app\nPGPASSWORD=x");
        assert_eq!(found[0].spec.user, "postgres");
        assert!(in_env("DB_CONNECTION=sqlite\nDB_HOST=127.0.0.1").is_empty());
    }

    #[test]
    fn the_list_never_contains_a_password() {
        let found = in_env("URL=postgres://ada:topsecret@localhost/shop");
        assert!(found[0].password.is_some());
        assert!(!serde_json::to_string(&found).unwrap().contains("topsecret"));
    }

    #[test]
    fn skips_examples_and_dependencies() {
        let folder = tempfile::tempdir().unwrap();
        let write = |path: &str| {
            let path = folder.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "A=postgres://u:p@h/d").unwrap();
        };
        for path in [
            ".env.local",
            "apps/web/.env",
            ".env.example",
            "node_modules/x/.env",
            "environment",
        ] {
            write(path);
        }
        let sources: Vec<_> = servers_in_files(folder.path())
            .into_iter()
            .map(|server| server.source)
            .collect();
        assert_eq!(sources, [".env.local", "apps/web/.env"]);
    }

    #[test]
    fn knows_the_logins_of_the_official_images() {
        let env = |pairs: &[(&str, &str)]| {
            pairs
                .iter()
                .map(|(name, value)| (name.to_string(), value.to_string()))
                .collect::<HashMap<_, _>>()
        };
        let postgres = env(&[("PG_MAJOR", "17"), ("POSTGRES_USER", "ada")]);
        assert_eq!(
            engine_of("my-company/db", &postgres),
            Some(ServerEngine::Postgres)
        );
        assert_eq!(
            login(ServerEngine::Postgres, &postgres),
            ("ada".into(), "ada".into(), None)
        );
        let app = env(&[("MYSQL_USER", "app"), ("MYSQL_PASSWORD", "x")]);
        assert_eq!(engine_of("wordpress", &app), None);
        assert_eq!(
            login(ServerEngine::MySql, &app),
            ("app".into(), String::new(), Some("x".into()))
        );
        let both = env(&[("MYSQL_USER", "app"), ("MYSQL_ROOT_PASSWORD", "r")]);
        assert_eq!(login(ServerEngine::MySql, &both).0, "root");
    }

    #[test]
    fn lists_a_container_the_project_points_at_once() {
        let mut container = in_env("A=postgres://shop:x@127.0.0.1:5432/shop").remove(0);
        container.id = "docker:db".into();
        let mut servers = in_env("A=postgres://ada:x@localhost:5432/app\nB=postgres://ada:x@localhost:5432/test\nC=postgres://ada:y@localhost:5432/app");
        servers.push(container.clone());
        let ids: Vec<_> = once_each(servers)
            .into_iter()
            .map(|server| server.id)
            .collect();
        assert_eq!(ids, ["env:.env#A", "env:.env#B"]);
        assert_eq!(once_each(vec![container]).len(), 1);
        assert_eq!(host_of_engine("tcp://build:2375"), "build");
        assert_eq!(host_of_engine("unix:///var/run/docker.sock"), "127.0.0.1");
    }
}
