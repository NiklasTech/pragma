use crate::modules::dap::client::DapClient;
use crate::modules::dap::exceptions::{self, DapExceptionInfo, ExceptionMode, ExceptionSupport};

use super::DapManager;

impl DapManager {
    /// Sends `mode` to every session and its child sessions; later children start with it too.
    pub async fn set_exception_breakpoints(
        &self,
        mode: ExceptionMode,
    ) -> std::result::Result<ExceptionSupport, String> {
        let targets = self.exception_targets().await?;
        for session in self.all_sessions().await {
            session.children.set_exceptions(mode).await;
        }
        for (client, offered) in &targets {
            exceptions::send(client, offered, mode).await?;
        }
        Ok(support_of(&targets))
    }

    /// What the adapters of the running sessions can stop on.
    pub async fn exception_support(&self) -> std::result::Result<ExceptionSupport, String> {
        Ok(support_of(&self.exception_targets().await?))
    }

    async fn exception_targets(
        &self,
    ) -> std::result::Result<Vec<(DapClient, Vec<String>)>, String> {
        let sessions = self.all_sessions().await;
        if sessions.is_empty() {
            return Err("No active debug session".to_string());
        }
        let mut targets = Vec::new();
        for session in sessions {
            targets.push((session.client.clone(), session.exception_filters.clone()));
            targets.extend(session.children.exception_targets().await);
        }
        Ok(targets)
    }

    /// The exception the thread of a session stopped on.
    pub async fn exception_info(
        &self,
        session_id: &str,
        thread_id: u64,
    ) -> std::result::Result<DapExceptionInfo, String> {
        let client = self.get_client(session_id).await?;
        let body = client
            .request(
                "exceptionInfo",
                Some(serde_json::json!({ "threadId": thread_id })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(exceptions::parse_exception_info(&body))
    }
}

fn support_of<C>(targets: &[(C, Vec<String>)]) -> ExceptionSupport {
    targets
        .iter()
        .map(|(_, offered)| exceptions::support(offered))
        .fold(ExceptionSupport::default(), |a, b| ExceptionSupport {
            uncaught: a.uncaught || b.uncaught,
            all: a.all || b.all,
        })
}
