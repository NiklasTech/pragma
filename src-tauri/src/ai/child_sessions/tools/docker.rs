//! Lets an agent see and drive the project's containers, like the Docker view does.

use serde_json::{json, Value};

fn container_only() -> Value {
    json!({
        "type": "object",
        "properties": {
            "container": { "type": "string", "description": "The container name or id as docker_list shows it." }
        },
        "required": ["container"]
    })
}

pub fn definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "docker_list",
            "description": "List the containers of the Docker runtime Pragma found (Docker Desktop, OrbStack, Colima, Podman), running and stopped, with image, state and the Compose project and service they belong to. Says when no runtime answers.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "docker_logs",
            "description": "Read the end of a container's log as plain text, for example to see why a database or API container exits.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "container": { "type": "string", "description": "The container name or id as docker_list shows it." },
                    "lines": { "type": "integer", "minimum": 1, "maximum": 500, "description": "How many of the last lines to return, 100 by default." }
                },
                "required": ["container"]
            }
        }),
        json!({
            "name": "docker_start",
            "description": "Start a stopped container. Follows the user's approval setting and may ask first.",
            "inputSchema": container_only()
        }),
        json!({
            "name": "docker_stop",
            "description": "Stop a running container. Follows the user's approval setting and may ask first.",
            "inputSchema": container_only()
        }),
        json!({
            "name": "docker_restart",
            "description": "Restart a container, for example after its configuration changed. Follows the user's approval setting and may ask first.",
            "inputSchema": container_only()
        }),
        json!({
            "name": "docker_compose",
            "description": "Run docker compose for the project's compose file: up (start in the background), build, restart, or down (stop and remove the containers; always asks the user first). Returns compose's output.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["up", "build", "restart", "down"], "description": "What compose should do." },
                    "build": { "type": "boolean", "description": "With up: build the images first." }
                },
                "required": ["action"]
            }
        }),
        json!({
            "name": "docker_images",
            "description": "List the engine's images, volumes and networks with their sizes and the containers that use them, for example to see what takes disk space.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "docker_remove",
            "description": "Remove a container (stopped first if it runs), an image, a volume with its data, or a network. Always asks the user first.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "kind": { "type": "string", "enum": ["container", "image", "volume", "network"], "description": "What to remove." },
                    "name": { "type": "string", "description": "The container, image, volume or network as docker_list or docker_images shows it." }
                },
                "required": ["kind", "name"]
            }
        }),
        json!({
            "name": "docker_prune",
            "description": "Remove what no container uses: stopped containers, unused images, unused anonymous volumes (named volumes stay), or unused networks. Always asks the user first. Returns what was removed and the space freed.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "kind": { "type": "string", "enum": ["container", "image", "volume", "network"], "description": "What to prune." }
                },
                "required": ["kind"]
            }
        }),
    ]
}
