//! Stopping on exceptions: the user's two choices, uncaught and all, mapped to the exception
//! filters each adapter reports in its `initialize` answer.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::modules::dap::client::DapClient;

/// Where the program should stop: at exceptions nothing catches, or at every one thrown.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(default)]
pub struct ExceptionMode {
    pub uncaught: bool,
    pub all: bool,
}

/// Which of the two choices the running adapter can carry out.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct ExceptionSupport {
    pub uncaught: bool,
    pub all: bool,
}

/// What the program stopped on: the exception's type and message.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapExceptionInfo {
    pub exception_id: String,
    pub type_name: Option<String>,
    pub message: Option<String>,
}

// js-debug: uncaught/all; debugpy: uncaught/raised; CodeLLDB: rust_panic/cpp_throw; Java:
// uncaught/caught.
const UNCAUGHT_FILTERS: [&str; 2] = ["uncaught", "rust_panic"];
const ALL_FILTERS: [&str; 4] = ["all", "raised", "caught", "cpp_throw"];

/// The filter ids of an `initialize` answer.
pub(crate) fn offered_filters(initialize_body: &Value) -> Vec<String> {
    initialize_body
        .get("exceptionBreakpointFilters")
        .and_then(Value::as_array)
        .map(|filters| {
            filters
                .iter()
                .filter_map(|filter| filter.get("filter").and_then(Value::as_str))
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

pub(crate) fn support(offered: &[String]) -> ExceptionSupport {
    let has = |known: &[&str]| offered.iter().any(|id| known.contains(&id.as_str()));
    ExceptionSupport {
        uncaught: has(&UNCAUGHT_FILTERS),
        all: has(&ALL_FILTERS),
    }
}

/// The offered filters that carry out `mode`; all exceptions include the uncaught ones.
pub(crate) fn filters_for(offered: &[String], mode: ExceptionMode) -> Vec<String> {
    offered
        .iter()
        .filter(|id| {
            let id = id.as_str();
            ((mode.uncaught || mode.all) && UNCAUGHT_FILTERS.contains(&id))
                || (mode.all && ALL_FILTERS.contains(&id))
        })
        .cloned()
        .collect()
}

/// Sends `mode` to one session; an adapter without exception filters gets nothing.
pub(crate) async fn send(
    client: &DapClient,
    offered: &[String],
    mode: ExceptionMode,
) -> Result<(), String> {
    if offered.is_empty() {
        return Ok(());
    }
    client
        .request(
            "setExceptionBreakpoints",
            Some(serde_json::json!({ "filters": filters_for(offered, mode) })),
            None,
        )
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Reads an `exceptionInfo` answer.
pub(crate) fn parse_exception_info(body: &Value) -> DapExceptionInfo {
    let text = |value: Option<&Value>| {
        value
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    };
    let details = body.get("details");
    let exception_id = text(body.get("exceptionId")).unwrap_or_default();
    let type_name = text(details.and_then(|d| d.get("typeName")));
    let message =
        text(details.and_then(|d| d.get("message"))).or_else(|| text(body.get("description")));
    // js-debug puts the whole `RangeError: message` line into the id.
    let (type_name, message) = match (type_name, message) {
        (None, None) => match exception_id.split_once(": ") {
            Some((kind, rest)) if is_type_name(kind) => {
                (Some(kind.to_string()), Some(rest.trim().to_string()))
            }
            _ => (None, None),
        },
        known => known,
    };
    DapExceptionInfo {
        exception_id,
        type_name,
        message,
    }
}

fn is_type_name(text: &str) -> bool {
    !text.is_empty()
        && text
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '.' | '$'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ids(list: &[&str]) -> Vec<String> {
        list.iter().map(|id| id.to_string()).collect()
    }

    #[test]
    fn reads_the_filters_an_adapter_offers() {
        let body = json!({ "exceptionBreakpointFilters": [
            { "filter": "raised", "label": "Raised Exceptions" },
            { "filter": "uncaught", "label": "Uncaught Exceptions", "default": true },
            { "filter": "userUnhandled", "label": "User Uncaught Exceptions" }
        ]});
        assert_eq!(
            offered_filters(&body),
            ["raised", "uncaught", "userUnhandled"]
        );
        assert!(offered_filters(&json!({})).is_empty());
    }

    #[test]
    fn maps_the_choices_to_each_adapters_filters() {
        let debugpy = ids(&["raised", "uncaught", "userUnhandled"]);
        let js_debug = ids(&["all", "uncaught"]);
        let lldb = ids(&["cpp_throw", "cpp_catch", "rust_panic"]);
        let uncaught = ExceptionMode {
            uncaught: true,
            all: false,
        };
        let all = ExceptionMode {
            uncaught: false,
            all: true,
        };

        assert_eq!(filters_for(&debugpy, uncaught), ["uncaught"]);
        assert_eq!(filters_for(&debugpy, all), ["raised", "uncaught"]);
        assert_eq!(filters_for(&js_debug, all), ["all", "uncaught"]);
        assert_eq!(filters_for(&lldb, uncaught), ["rust_panic"]);
        assert!(filters_for(&js_debug, ExceptionMode::default()).is_empty());
    }

    #[test]
    fn support_says_which_choices_work() {
        assert_eq!(
            support(&ids(&["all", "uncaught"])),
            ExceptionSupport {
                uncaught: true,
                all: true
            }
        );
        assert_eq!(support(&[]), ExceptionSupport::default());
    }

    #[test]
    fn exception_info_gives_type_and_message() {
        let debugpy = json!({
            "exceptionId": "ZeroDivisionError",
            "description": "division by zero",
            "breakMode": "unhandled",
            "details": { "typeName": "ZeroDivisionError", "message": "division by zero" }
        });
        assert_eq!(
            parse_exception_info(&debugpy),
            DapExceptionInfo {
                exception_id: "ZeroDivisionError".into(),
                type_name: Some("ZeroDivisionError".into()),
                message: Some("division by zero".into()),
            }
        );
        let described =
            json!({ "exceptionId": "Error", "description": "Error: boom\n    at main" });
        assert_eq!(
            parse_exception_info(&described).message.as_deref(),
            Some("Error: boom\n    at main")
        );
        let js_debug = json!({ "exceptionId": "RangeError: cannot divide 1 by zero" });
        let info = parse_exception_info(&js_debug);
        assert_eq!(info.type_name.as_deref(), Some("RangeError"));
        assert_eq!(info.message.as_deref(), Some("cannot divide 1 by zero"));
        let thrown_text = json!({ "exceptionId": "something went wrong: badly" });
        assert_eq!(parse_exception_info(&thrown_text).type_name, None);
    }
}
