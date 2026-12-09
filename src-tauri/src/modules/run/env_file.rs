//! Reads `.env` files for processes: `KEY=value` lines with `export`, quotes and `#` comments.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::str::Lines;

/// The variables of a process and the env files it names that do not exist.
#[derive(Debug, Default)]
pub(crate) struct ProcessEnv {
    pub(crate) env: HashMap<String, String>,
    pub(crate) missing: Vec<PathBuf>,
}

/// Loads `files` (relative to `cwd`) in order, later files winning, then lays `env` on top.
pub(crate) fn process_env(
    cwd: &str,
    files: &[String],
    env: &HashMap<String, String>,
) -> ProcessEnv {
    let mut out = ProcessEnv::default();
    for file in files
        .iter()
        .map(|file| file.trim())
        .filter(|f| !f.is_empty())
    {
        let path = Path::new(cwd).join(file);
        match std::fs::read_to_string(&path) {
            Ok(text) => out.env.extend(parse(&text)),
            Err(_) => out.missing.push(path),
        }
    }
    out.env
        .extend(env.iter().map(|(key, value)| (key.clone(), value.clone())));
    out
}

/// The `KEY=value` pairs of an env file, in file order. Lines that are not assignments are skipped.
pub(crate) fn parse(text: &str) -> Vec<(String, String)> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines();
    let mut pairs = Vec::new();
    while let Some(raw) = lines.next() {
        let line = raw.trim_start();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line
            .strip_prefix("export")
            .filter(|rest| rest.starts_with([' ', '\t']))
            .map_or(line, str::trim_start);
        let Some((key, rest)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        if !valid_key(key) {
            continue;
        }
        let rest = rest.trim_start();
        let value = match rest.chars().next() {
            Some(quote @ ('"' | '\'' | '`')) => {
                quoted(quote, &rest[1..], &mut lines).unwrap_or_else(|| unquoted(rest))
            }
            _ => unquoted(rest),
        };
        pairs.push((key.to_string(), value));
    }
    pairs
}

fn valid_key(key: &str) -> bool {
    let mut chars = key.chars();
    chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.')
}

/// An unquoted value ends at a ` #` comment; surrounding blanks are dropped.
fn unquoted(rest: &str) -> String {
    let end = rest
        .char_indices()
        .find(|&(i, c)| c == '#' && rest[..i].ends_with([' ', '\t']))
        .map_or(rest.len(), |(i, _)| i);
    rest[..end].trim_end().to_string()
}

/// A quoted value, which may span lines. Double quotes know `\n`, `\t`, `\"` and `\\`. Without a
/// closing quote it is `None` and no line is consumed.
fn quoted(quote: char, first: &str, lines: &mut Lines<'_>) -> Option<String> {
    let mut ahead = lines.clone();
    let mut value = String::new();
    let mut current = first;
    loop {
        let mut chars = current.chars();
        while let Some(c) = chars.next() {
            if c == quote {
                *lines = ahead;
                return Some(value);
            }
            if c != '\\' || quote != '"' {
                value.push(c);
                continue;
            }
            match chars.next() {
                Some('n') => value.push('\n'),
                Some('r') => value.push('\r'),
                Some('t') => value.push('\t'),
                Some(c @ ('"' | '\\')) => value.push(c),
                Some(other) => {
                    value.push('\\');
                    value.push(other);
                }
                None => value.push('\\'),
            }
        }
        current = ahead.next()?;
        value.push('\n');
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map(text: &str) -> HashMap<String, String> {
        parse(text).into_iter().collect()
    }

    #[test]
    fn reads_plain_exported_and_empty_values() {
        let env = map("# database\nDB_URL=postgres://localhost/app\nexport API_KEY = abc123\nEMPTY=\nexported=1\n");
        assert_eq!(env["DB_URL"], "postgres://localhost/app");
        assert_eq!(env["API_KEY"], "abc123");
        assert_eq!(env["EMPTY"], "");
        assert_eq!(env["exported"], "1");
    }

    #[test]
    fn drops_comments_after_unquoted_values_only() {
        let env = map("A=one # note\nB=two#three\nC=\"four # five\"\nD='six' # seven\n");
        assert_eq!(env["A"], "one");
        assert_eq!(env["B"], "two#three");
        assert_eq!(env["C"], "four # five");
        assert_eq!(env["D"], "six");
    }

    #[test]
    fn double_quotes_know_escapes_and_span_lines() {
        let env = map(
            "A=\"line\\nnext \\\"q\\\"\"\nKEY=\"-----BEGIN\nabc\n-----END\"\nB='raw\\n'\nAFTER=x\n",
        );
        assert_eq!(env["A"], "line\nnext \"q\"");
        assert_eq!(env["KEY"], "-----BEGIN\nabc\n-----END");
        assert_eq!(env["B"], "raw\\n");
        assert_eq!(env["AFTER"], "x");
    }

    #[test]
    fn an_unclosed_quote_does_not_swallow_the_next_lines() {
        let env = map("A=\"open\nB=2\n");
        assert_eq!(env["A"], "\"open");
        assert_eq!(env["B"], "2");
    }

    #[test]
    fn skips_lines_that_are_not_assignments() {
        let env = map("\u{feff}just text\n1BAD=x\n=y\r\nGOOD=ok\r\n");
        assert_eq!(env.len(), 1);
        assert_eq!(env["GOOD"], "ok");
    }

    #[test]
    fn later_files_win_and_the_process_env_wins_over_all() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(".env"), "A=file\nB=file\nC=file\n").unwrap();
        std::fs::write(dir.path().join(".env.local"), "B=local\n").unwrap();
        let own = HashMap::from([("C".to_string(), "own".to_string())]);
        let files = [
            ".env".to_string(),
            ".env.local".to_string(),
            "missing.env".to_string(),
        ];

        let loaded = process_env(dir.path().to_str().unwrap(), &files, &own);

        assert_eq!(loaded.env["A"], "file");
        assert_eq!(loaded.env["B"], "local");
        assert_eq!(loaded.env["C"], "own");
        assert_eq!(loaded.missing, [dir.path().join("missing.env")]);
    }
}
