pub mod manager;
pub mod manifest;

pub use manager::{enriched_path, CLIChatMessage, CLIChatRequest, CLIManager, CLIStatus};
pub use manifest::{built_in_manifests, get_manifest};
