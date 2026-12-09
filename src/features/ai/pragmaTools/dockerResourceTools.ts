import { invoke } from "@tauri-apps/api/core";

import { readStringInput } from "@/features/agent/toolInput";
import { dockerSize, usedBy } from "@/shared/lib/dockerFormat";
import { useDockerStore } from "@/shared/stores/docker";
import type {
  DockerImage,
  DockerNetwork,
  DockerResourceKind,
  DockerVolume,
  PruneResult,
} from "@/shared/stores/dockerResources";

import { requestSpawnApproval } from "../children/acpSpawn";
import type { PragmaToolContext, PragmaToolHandler } from "./types";

const KINDS: readonly DockerResourceKind[] = ["container", "image", "volume", "network"];

function readKind(args: unknown): DockerResourceKind {
  const kind = readStringInput(args, "kind");
  const match = KINDS.find((known) => known === kind);
  if (!match) throw new Error("kind must be container, image, volume or network");
  return match;
}

async function images(): Promise<string> {
  const [imageList, volumes, networks] = await Promise.all([
    invoke<DockerImage[]>("docker_list_images"),
    invoke<DockerVolume[]>("docker_list_volumes"),
    invoke<DockerNetwork[]>("docker_list_networks"),
  ]);
  const imageRows = imageList.map((image) => {
    const name = image.tags.join(", ") || `<none> ${image.id.replace(/^sha256:/, "").slice(0, 12)}`;
    return `- ${name} (${dockerSize(image.size)}, ${usedBy(image.containers)})`;
  });
  const volumeRows = volumes.map((volume) => {
    const size = volume.size === null ? "" : `${dockerSize(volume.size)}, `;
    return `- ${volume.name} (${size}${usedBy(volume.containers)})`;
  });
  const networkRows = networks.map((network) => {
    const builtin = network.builtin ? ", built in" : "";
    return `- ${network.name} (${network.driver}${builtin}, ${usedBy(network.containers)})`;
  });
  const section = (title: string, rows: string[]) =>
    `${title}:\n${rows.length > 0 ? rows.join("\n") : "- none"}`;
  return [
    section("Images", imageRows),
    section("Volumes", volumeRows),
    section("Networks", networkRows),
  ].join("\n\n");
}

/** Removal deletes data for good, so it asks even when agent actions are approved automatically. */
async function approved(context: PragmaToolContext, tool: string, args: unknown, what: string) {
  return requestSpawnApproval(context.sessionId, {
    toolCallId: context.requestId,
    toolName: tool,
    args,
    description: what,
  });
}

async function remove(args: unknown, context: PragmaToolContext): Promise<string> {
  const kind = readKind(args);
  const name = readStringInput(args, "name").trim();
  if (!name) throw new Error("name is required");
  if (!(await approved(context, "docker_remove", args, `Remove ${kind} ${name}`))) {
    return `The user did not allow it. ${name} is unchanged.`;
  }
  await invoke("docker_remove_resource", { req: { kind, id: name } });
  if (kind === "container") void useDockerStore.getState().loadContainers();
  return `Removed ${kind} ${name}.`;
}

const PRUNE_WHAT: Record<DockerResourceKind, string> = {
  container: "stopped containers",
  image: "unused images",
  volume: "unused anonymous volumes",
  network: "unused networks",
};

async function prune(args: unknown, context: PragmaToolContext): Promise<string> {
  const kind = readKind(args);
  const what = PRUNE_WHAT[kind];
  if (!(await approved(context, "docker_prune", args, `Remove all ${what}`))) {
    return "The user did not allow it. Nothing changed.";
  }
  const result = await invoke<PruneResult>("docker_prune", { req: { kind } });
  if (kind === "container") void useDockerStore.getState().loadContainers();
  if (result.removed.length === 0) return `There were no ${what}.`;
  const freed = result.space_reclaimed > 0 ? `, freed ${dockerSize(result.space_reclaimed)}` : "";
  return `Removed ${result.removed.length} ${what}${freed}:\n${result.removed.map((item) => `- ${item}`).join("\n")}`;
}

export const DOCKER_RESOURCE_TOOLS: Record<string, PragmaToolHandler> = {
  docker_images: images,
  docker_remove: remove,
  docker_prune: prune,
};
