use crate::modules::dap::breakpoints::to_request_breakpoints;
use crate::modules::dap::types::{
    DapBreakpoint, DapEvaluateResult, DapScope, DapSourceBreakpoint, DapStackFrame, DapVariable,
};

use super::DapManager;

impl DapManager {
    /// Sends a file's breakpoints to every session whose adapter debugs such files; the newest
    /// session's answer is the one the editor shows.
    pub async fn set_breakpoints(
        &self,
        file_path: &str,
        breakpoints: &[DapSourceBreakpoint],
    ) -> std::result::Result<Vec<DapBreakpoint>, String> {
        let mut body = None;
        for session in self.all_sessions().await {
            if !debugs_file(&session.adapter, file_path) {
                continue;
            }
            session.children.remember(file_path, breakpoints).await;
            for (client, capabilities) in session.clients().await {
                body = Some(
                    client
                        .request(
                            "setBreakpoints",
                            Some(serde_json::json!({
                                "source": { "path": file_path },
                                "breakpoints": to_request_breakpoints(breakpoints, capabilities),
                                "sourceModified": false,
                            })),
                            None,
                        )
                        .await
                        .map_err(|e| e.to_string())?,
                );
            }
        }
        let body = body.unwrap_or_default();

        let breakpoints = body
            .get("breakpoints")
            .cloned()
            .unwrap_or(serde_json::Value::Array(Vec::new()));
        serde_json::from_value(breakpoints).map_err(|e| e.to_string())
    }

    pub async fn continue_(
        &self,
        session_id: &str,
        thread_id: u64,
    ) -> std::result::Result<(), String> {
        let client = self.get_client(session_id).await?;
        client
            .request(
                "continue",
                Some(serde_json::json!({ "threadId": thread_id })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn pause(&self, session_id: &str, thread_id: u64) -> std::result::Result<(), String> {
        let client = self.get_client(session_id).await?;
        client
            .request(
                "pause",
                Some(serde_json::json!({ "threadId": thread_id })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn next(&self, session_id: &str, thread_id: u64) -> std::result::Result<(), String> {
        let client = self.get_client(session_id).await?;
        client
            .request(
                "next",
                Some(serde_json::json!({ "threadId": thread_id })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn step_in(
        &self,
        session_id: &str,
        thread_id: u64,
    ) -> std::result::Result<(), String> {
        let client = self.get_client(session_id).await?;
        client
            .request(
                "stepIn",
                Some(serde_json::json!({ "threadId": thread_id })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn step_out(
        &self,
        session_id: &str,
        thread_id: u64,
    ) -> std::result::Result<(), String> {
        let client = self.get_client(session_id).await?;
        client
            .request(
                "stepOut",
                Some(serde_json::json!({ "threadId": thread_id })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn stack_trace(
        &self,
        session_id: &str,
        thread_id: u64,
    ) -> std::result::Result<Vec<DapStackFrame>, String> {
        let client = self.get_client(session_id).await?;
        let body = client
            .request(
                "stackTrace",
                Some(serde_json::json!({
                    "threadId": thread_id,
                    "startFrame": 0,
                    "levels": 50,
                })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;

        let frames = body
            .get("stackFrames")
            .cloned()
            .unwrap_or(serde_json::Value::Array(Vec::new()));
        serde_json::from_value(frames).map_err(|e| e.to_string())
    }

    pub async fn scopes(
        &self,
        session_id: &str,
        frame_id: u64,
    ) -> std::result::Result<Vec<DapScope>, String> {
        let client = self.get_client(session_id).await?;
        let body = client
            .request(
                "scopes",
                Some(serde_json::json!({ "frameId": frame_id })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;

        let scopes = body
            .get("scopes")
            .cloned()
            .unwrap_or(serde_json::Value::Array(Vec::new()));
        serde_json::from_value(scopes).map_err(|e| e.to_string())
    }

    pub async fn variables(
        &self,
        session_id: &str,
        variables_reference: u64,
    ) -> std::result::Result<Vec<DapVariable>, String> {
        let client = self.get_client(session_id).await?;
        let body = client
            .request(
                "variables",
                Some(serde_json::json!({ "variablesReference": variables_reference })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;

        let variables = body
            .get("variables")
            .cloned()
            .unwrap_or(serde_json::Value::Array(Vec::new()));
        serde_json::from_value(variables).map_err(|e| e.to_string())
    }

    pub async fn evaluate(
        &self,
        session_id: &str,
        expression: &str,
        frame_id: Option<u64>,
        context: &str,
    ) -> std::result::Result<DapEvaluateResult, String> {
        let client = self.get_client(session_id).await?;
        let mut arguments = serde_json::json!({
            "expression": expression,
            "context": context,
        });
        if let Some(frame_id) = frame_id {
            arguments["frameId"] = serde_json::json!(frame_id);
        }

        let body = client
            .request("evaluate", Some(arguments), None)
            .await
            .map_err(|e| e.to_string())?;
        serde_json::from_value(body).map_err(|e| e.to_string())
    }
}

/// Whether an adapter debugs `path`, by its extension; a file of unknown kind goes to every one.
pub(crate) fn debugs_file(adapter: &str, path: &str) -> bool {
    let extension = std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let adapters: &[&str] = match extension.as_str() {
        "js" | "mjs" | "cjs" | "jsx" | "ts" | "mts" | "cts" | "tsx" | "vue" | "svelte" => &["node"],
        "py" | "pyw" => &["python"],
        "go" => &["go"],
        "java" | "kt" => &["java"],
        "rs" | "c" | "cc" | "cpp" | "cxx" | "h" | "hpp" | "m" | "mm" | "swift" | "zig" => &["lldb"],
        _ => return true,
    };
    adapters.contains(&adapter)
}

#[cfg(test)]
mod tests {
    use super::debugs_file;

    #[test]
    fn breakpoints_go_to_the_sessions_of_their_language() {
        assert!(debugs_file("node", "/p/src/app.ts"));
        assert!(!debugs_file("python", "/p/src/app.ts"));
        assert!(debugs_file("python", "/p/job.py"));
        assert!(debugs_file("lldb", "/p/src/main.rs"));
        assert!(debugs_file("go", "/p/Makefile"));
    }
}
