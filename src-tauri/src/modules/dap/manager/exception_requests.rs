use crate::modules::dap::exceptions::{self, DapExceptionInfo, ExceptionMode, ExceptionSupport};

use super::DapManager;

impl DapManager {
    /// Sends `mode` to the session and every child session; later children start with it too.
    pub async fn set_exception_breakpoints(
        &self,
        mode: ExceptionMode,
    ) -> std::result::Result<ExceptionSupport, String> {
        let session = self.get_session().await?;
        session.children.set_exceptions(mode).await;
        let mut targets = vec![(session.client.clone(), session.exception_filters.clone())];
        targets.extend(session.children.exception_targets().await);
        for (client, offered) in &targets {
            exceptions::send(client, offered, mode).await?;
        }
        Ok(support_of(&targets))
    }

    /// What the session's adapters can stop on.
    pub async fn exception_support(&self) -> std::result::Result<ExceptionSupport, String> {
        let session = self.get_session().await?;
        let mut targets = vec![(session.client.clone(), session.exception_filters.clone())];
        targets.extend(session.children.exception_targets().await);
        Ok(support_of(&targets))
    }

    /// The exception the thread stopped on.
    pub async fn exception_info(
        &self,
        thread_id: u64,
    ) -> std::result::Result<DapExceptionInfo, String> {
        let client = self.get_client().await?;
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
