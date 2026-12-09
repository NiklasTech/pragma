//! Images, volumes and networks of the container engine, what uses them, and removing or
//! pruning them. Every removal is confirmed by the user in the view or the agent's approval.

use std::collections::HashMap;

use bollard::models::ContainerSummary;
use bollard::query_parameters::{
    DataUsageOptionsBuilder, ListContainersOptionsBuilder, ListImagesOptionsBuilder,
    ListNetworksOptions, ListVolumesOptions, PruneContainersOptions, PruneImagesOptionsBuilder,
    PruneNetworksOptions, PruneVolumesOptions, RemoveContainerOptionsBuilder,
    RemoveImageOptionsBuilder, RemoveVolumeOptionsBuilder,
};
use bollard::Docker;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::docker_endpoint;

/// Networks every engine creates itself; they cannot be removed.
const BUILTIN_NETWORKS: [&str; 3] = ["bridge", "host", "none"];

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DockerImage {
    pub id: String,
    /// `repo:tag` names; empty for a dangling image.
    pub tags: Vec<String>,
    pub size: i64,
    pub created: i64,
    pub containers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DockerVolume {
    pub name: String,
    pub driver: String,
    /// Bytes on disk, when the engine reports it.
    pub size: Option<i64>,
    pub containers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DockerNetwork {
    pub id: String,
    pub name: String,
    pub driver: String,
    pub scope: String,
    pub builtin: bool,
    pub containers: Vec<String>,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ResourceKind {
    Container,
    Image,
    Volume,
    Network,
}

#[derive(Debug, Deserialize)]
pub struct RemoveResourceRequest {
    pub kind: ResourceKind,
    pub id: String,
}

#[derive(Debug, Deserialize)]
pub struct PruneRequest {
    pub kind: ResourceKind,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PruneResult {
    pub removed: Vec<String>,
    pub space_reclaimed: i64,
}

/// Which containers use each image, volume and network, by container name.
#[derive(Debug, Default, PartialEq)]
struct Usage {
    images: HashMap<String, Vec<String>>,
    volumes: HashMap<String, Vec<String>>,
    networks: HashMap<String, Vec<String>>,
}

fn container_label(container: &ContainerSummary) -> String {
    container
        .names
        .as_ref()
        .and_then(|names| names.first())
        .map(|name| name.trim_start_matches('/').to_string())
        .or_else(|| {
            container
                .id
                .as_ref()
                .map(|id| id.chars().take(12).collect())
        })
        .unwrap_or_default()
}

fn usage(containers: &[ContainerSummary]) -> Usage {
    let mut usage = Usage::default();
    for container in containers {
        let name = container_label(container);
        if let Some(image) = &container.image_id {
            usage
                .images
                .entry(image.clone())
                .or_default()
                .push(name.clone());
        }
        for mount in container.mounts.iter().flatten() {
            if mount.typ.as_deref() == Some("volume") {
                if let Some(volume) = &mount.name {
                    usage
                        .volumes
                        .entry(volume.clone())
                        .or_default()
                        .push(name.clone());
                }
            }
        }
        let networks = container
            .network_settings
            .as_ref()
            .and_then(|settings| settings.networks.as_ref());
        for network in networks.into_iter().flat_map(|networks| networks.keys()) {
            usage
                .networks
                .entry(network.clone())
                .or_default()
                .push(name.clone());
        }
    }
    usage
}

fn real_tags(tags: Vec<String>) -> Vec<String> {
    tags.into_iter()
        .filter(|tag| tag != "<none>:<none>")
        .collect()
}

/// Volume sizes from the engine's disk usage, which lists volumes in either layout of the API.
fn volume_sizes(df: &Value) -> HashMap<String, i64> {
    let items = df
        .pointer("/VolumeUsage/Items")
        .or_else(|| df.get("Volumes"))
        .and_then(Value::as_array);
    items
        .into_iter()
        .flatten()
        .filter_map(|volume| {
            let name = volume.get("Name")?.as_str()?.to_string();
            let size = volume.pointer("/UsageData/Size")?.as_i64()?;
            // The engine reports -1 when it did not measure the volume.
            (size >= 0).then_some((name, size))
        })
        .collect()
}

/// Image ids, references, volume and network names: the characters Docker allows in them.
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 256
        && !id.contains("..")
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-' | ':' | '/' | '@'))
}

async fn client() -> Result<Docker, String> {
    docker_endpoint::connect().await.map(|(docker, _)| docker)
}

async fn all_containers(docker: &Docker) -> Result<Vec<ContainerSummary>, String> {
    docker
        .list_containers(Some(
            ListContainersOptionsBuilder::default().all(true).build(),
        ))
        .await
        .map_err(|e| format!("Failed to list containers: {e}"))
}

fn names(map: &mut HashMap<String, Vec<String>>, key: &str) -> Vec<String> {
    let mut names = map.remove(key).unwrap_or_default();
    names.sort();
    names
}

#[tauri::command]
pub async fn docker_list_images() -> Result<Vec<DockerImage>, String> {
    let docker = client().await?;
    let mut usage = usage(&all_containers(&docker).await?);
    let images = docker
        .list_images(Some(ListImagesOptionsBuilder::default().all(false).build()))
        .await
        .map_err(|e| format!("Failed to list images: {e}"))?;
    let mut images: Vec<DockerImage> = images
        .into_iter()
        .map(|image| DockerImage {
            containers: names(&mut usage.images, &image.id),
            id: image.id,
            tags: real_tags(image.repo_tags),
            size: image.size,
            created: image.created,
        })
        .collect();
    images.sort_by_key(|image| std::cmp::Reverse(image.size));
    Ok(images)
}

#[tauri::command]
pub async fn docker_list_volumes() -> Result<Vec<DockerVolume>, String> {
    let docker = client().await?;
    let mut usage = usage(&all_containers(&docker).await?);
    let volumes = docker
        .list_volumes(None::<ListVolumesOptions>)
        .await
        .map_err(|e| format!("Failed to list volumes: {e}"))?
        .volumes
        .unwrap_or_default();
    let options = DataUsageOptionsBuilder::default().verbose(true).build();
    // Sizes are a bonus; bollard cannot send a `type` filter, so the engine measures everything.
    let sizes = docker
        .df(Some(options))
        .await
        .ok()
        .and_then(|df| serde_json::to_value(df).ok())
        .map(|df| volume_sizes(&df))
        .unwrap_or_default();
    let mut volumes: Vec<DockerVolume> = volumes
        .into_iter()
        .map(|volume| DockerVolume {
            size: sizes.get(&volume.name).copied(),
            containers: names(&mut usage.volumes, &volume.name),
            name: volume.name,
            driver: volume.driver,
        })
        .collect();
    volumes.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(volumes)
}

#[tauri::command]
pub async fn docker_list_networks() -> Result<Vec<DockerNetwork>, String> {
    let docker = client().await?;
    let mut usage = usage(&all_containers(&docker).await?);
    let networks = docker
        .list_networks(None::<ListNetworksOptions>)
        .await
        .map_err(|e| format!("Failed to list networks: {e}"))?;
    let mut networks: Vec<DockerNetwork> = networks
        .into_iter()
        .map(|network| {
            let name = network.name.unwrap_or_default();
            DockerNetwork {
                id: network.id.unwrap_or_default(),
                builtin: BUILTIN_NETWORKS.contains(&name.as_str()),
                containers: names(&mut usage.networks, &name),
                driver: network.driver.unwrap_or_default(),
                scope: network.scope.unwrap_or_default(),
                name,
            }
        })
        .collect();
    networks.sort_by(|a, b| a.builtin.cmp(&b.builtin).then(a.name.cmp(&b.name)));
    Ok(networks)
}

#[tauri::command]
pub async fn docker_remove_resource(req: RemoveResourceRequest) -> Result<(), String> {
    if !valid_id(&req.id) {
        return Err("A valid id or name is required.".to_string());
    }
    let docker = client().await?;
    let id = req.id.as_str();
    match req.kind {
        // A running container is stopped first; its anonymous volumes stay for a prune.
        ResourceKind::Container => docker
            .remove_container(
                id,
                Some(RemoveContainerOptionsBuilder::default().force(true).build()),
            )
            .await
            .map_err(|e| format!("Failed to remove the container: {e}")),
        ResourceKind::Image => docker
            .remove_image(id, Some(RemoveImageOptionsBuilder::default().build()), None)
            .await
            .map(|_| ())
            .map_err(|e| format!("Failed to remove the image: {e}")),
        ResourceKind::Volume => docker
            .remove_volume(id, Some(RemoveVolumeOptionsBuilder::default().build()))
            .await
            .map_err(|e| format!("Failed to remove the volume: {e}")),
        ResourceKind::Network => {
            if BUILTIN_NETWORKS.contains(&id) {
                return Err(format!("The {id} network belongs to the engine."));
            }
            docker
                .remove_network(id)
                .await
                .map_err(|e| format!("Failed to remove the network: {e}"))
        }
    }
}

#[tauri::command]
pub async fn docker_prune(req: PruneRequest) -> Result<PruneResult, String> {
    let docker = client().await?;
    let failed = |e: bollard::errors::Error| format!("Failed to prune: {e}");
    match req.kind {
        ResourceKind::Container => {
            let result = docker
                .prune_containers(None::<PruneContainersOptions>)
                .await
                .map_err(failed)?;
            Ok(PruneResult {
                removed: result.containers_deleted.unwrap_or_default(),
                space_reclaimed: result.space_reclaimed.unwrap_or(0),
            })
        }
        ResourceKind::Image => {
            // Every image no container uses, tagged or not, like `docker image prune --all`.
            let filters = HashMap::from([("dangling", vec!["false"])]);
            let options = PruneImagesOptionsBuilder::default()
                .filters(&filters)
                .build();
            let result = docker.prune_images(Some(options)).await.map_err(failed)?;
            Ok(PruneResult {
                removed: result
                    .images_deleted
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|item| item.untagged.or(item.deleted))
                    .collect(),
                space_reclaimed: result.space_reclaimed.unwrap_or(0),
            })
        }
        ResourceKind::Volume => {
            // Anonymous volumes only, as `docker volume prune` does: named ones may hold data.
            let result = docker
                .prune_volumes(None::<PruneVolumesOptions>)
                .await
                .map_err(failed)?;
            Ok(PruneResult {
                removed: result.volumes_deleted.unwrap_or_default(),
                space_reclaimed: result.space_reclaimed.unwrap_or(0),
            })
        }
        ResourceKind::Network => {
            let result = docker
                .prune_networks(None::<PruneNetworksOptions>)
                .await
                .map_err(failed)?;
            Ok(PruneResult {
                removed: result.networks_deleted.unwrap_or_default(),
                space_reclaimed: 0,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bollard::models::{ContainerSummaryNetworkSettings, EndpointSettings, MountPoint};
    use serde_json::json;

    fn container(name: &str, image: &str, volumes: &[&str], networks: &[&str]) -> ContainerSummary {
        ContainerSummary {
            id: Some(format!("{name}-id")),
            names: Some(vec![format!("/{name}")]),
            image_id: Some(image.to_string()),
            mounts: Some(
                volumes
                    .iter()
                    .map(|volume| MountPoint {
                        typ: Some("volume".to_string()),
                        name: Some(volume.to_string()),
                        ..MountPoint::default()
                    })
                    .chain([MountPoint {
                        typ: Some("bind".to_string()),
                        name: None,
                        source: Some("/src".to_string()),
                        ..MountPoint::default()
                    }])
                    .collect(),
            ),
            network_settings: Some(ContainerSummaryNetworkSettings {
                networks: Some(
                    networks
                        .iter()
                        .map(|n| (n.to_string(), EndpointSettings::default()))
                        .collect(),
                ),
            }),
            ..ContainerSummary::default()
        }
    }

    #[test]
    fn usage_names_the_containers_of_each_image_volume_and_network() {
        let usage = usage(&[
            container("db", "sha256:pg", &["pgdata"], &["app_default"]),
            container("web", "sha256:node", &[], &["app_default", "bridge"]),
        ]);

        assert_eq!(usage.images["sha256:pg"], ["db"]);
        assert_eq!(usage.volumes["pgdata"], ["db"]);
        assert_eq!(usage.volumes.len(), 1);
        let mut on_default = usage.networks["app_default"].clone();
        on_default.sort();
        assert_eq!(on_default, ["db", "web"]);
        assert_eq!(usage.networks["bridge"], ["web"]);
    }

    #[test]
    fn dangling_tags_are_dropped() {
        assert!(real_tags(vec!["<none>:<none>".to_string()]).is_empty());
        assert_eq!(real_tags(vec!["postgres:16".to_string()]), ["postgres:16"]);
    }

    #[test]
    fn volume_sizes_come_from_either_disk_usage_layout() {
        let current = json!({ "VolumeUsage": { "Items": [
            { "Name": "pgdata", "UsageData": { "Size": 2048, "RefCount": 1 } },
            { "Name": "unmeasured", "UsageData": { "Size": -1, "RefCount": 0 } }
        ] } });
        let legacy = json!({ "Volumes": [
            { "Name": "cache", "UsageData": { "Size": 10, "RefCount": 0 } }
        ] });

        assert_eq!(
            volume_sizes(&current),
            HashMap::from([("pgdata".to_string(), 2048)])
        );
        assert_eq!(
            volume_sizes(&legacy),
            HashMap::from([("cache".to_string(), 10)])
        );
        assert!(volume_sizes(&json!({})).is_empty());
    }

    #[test]
    fn ids_take_references_but_not_paths() {
        assert!(valid_id("sha256:3f2a9c"));
        assert!(valid_id("ghcr.io/org/app:1.2@sha256:abc"));
        assert!(valid_id("app_pgdata"));
        assert!(!valid_id(""));
        assert!(!valid_id("../etc"));
        assert!(!valid_id("a b"));
    }

    #[test]
    fn kinds_read_as_lowercase_words() {
        let req: RemoveResourceRequest =
            serde_json::from_value(json!({ "kind": "volume", "id": "pgdata" })).unwrap();
        assert_eq!(req.kind, ResourceKind::Volume);
        assert!(serde_json::from_value::<PruneRequest>(json!({ "kind": "everything" })).is_err());
    }
}
