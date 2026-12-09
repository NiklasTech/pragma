import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { toast } from "sonner";
import { Broom, Cube, HardDrives, Graph, Spinner, Trash } from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import {
  useDockerResources,
  type DockerImage,
  type DockerListKind,
  type DockerNetwork,
  type DockerVolume,
} from "@/shared/stores/dockerResources";
import { ConfirmDockerAction, type DockerConfirmRequest } from "./ConfirmDockerAction";
import { dockerSize, usedBy } from "@/shared/lib/dockerFormat";

/** One image, volume or network as a row of the view. */
interface ResourceRow {
  id: string;
  title: string;
  detail: string;
  size: number | null;
  containers: string[];
  /** Why it cannot be removed, or null when it can. */
  locked: string | null;
  remove: string;
}

const ANONYMOUS_VOLUME = /^[0-9a-f]{64}$/;

function imageRow(image: DockerImage): ResourceRow {
  const shortId = image.id.replace(/^sha256:/, "").slice(0, 12);
  const title = image.tags[0] ?? `<none> ${shortId}`;
  const more = image.tags.length > 1 ? ` · +${image.tags.length - 1} tags` : "";
  return {
    id: image.id,
    title,
    detail: `${shortId}${more}`,
    size: image.size,
    containers: image.containers,
    locked: image.containers.length > 0 ? "Remove its containers first" : null,
    remove: `${title} is deleted from the engine. It can be pulled or built again.`,
  };
}

function volumeRow(volume: DockerVolume): ResourceRow {
  const anonymous = ANONYMOUS_VOLUME.test(volume.name);
  const title = anonymous ? `${volume.name.slice(0, 12)} (anonymous)` : volume.name;
  return {
    id: volume.name,
    title,
    detail: volume.driver,
    size: volume.size,
    containers: volume.containers,
    locked: volume.containers.length > 0 ? "Remove its containers first" : null,
    remove: `${title} and all data in it are deleted for good.`,
  };
}

function networkRow(network: DockerNetwork): ResourceRow {
  return {
    id: network.id || network.name,
    title: network.name,
    detail: `${network.driver} · ${network.scope}`,
    size: null,
    containers: network.containers,
    locked: network.builtin
      ? "Belongs to the engine"
      : network.containers.length > 0
        ? "Disconnect its containers first"
        : null,
    remove: `The ${network.name} network is deleted.`,
  };
}

interface KindCopy {
  icon: Icon;
  noun: string;
  empty: string;
  prune: string;
  pruneDescription: (rows: ResourceRow[]) => string;
}

function unusedSummary(rows: ResourceRow[], noun: string): string {
  const unused = rows.filter((row) => row.containers.length === 0 && row.locked === null);
  const size = unused.reduce((sum, row) => sum + (row.size ?? 0), 0);
  return `${unused.length} ${noun}${size > 0 ? `, ${dockerSize(size)}` : ""}`;
}

const COPY: Record<DockerListKind, KindCopy> = {
  image: {
    icon: Cube,
    noun: "images",
    empty: "No images. Pull or build one to see it here.",
    prune: "Remove unused images",
    pruneDescription: (rows) =>
      `Deletes every image no container uses (${unusedSummary(rows, "images")}). They can be pulled or built again.`,
  },
  volume: {
    icon: HardDrives,
    noun: "volumes",
    empty: "No volumes.",
    prune: "Remove unused anonymous volumes",
    pruneDescription: () =>
      "Deletes the anonymous volumes no container uses, with their data. Named volumes stay; remove those one by one.",
  },
  network: {
    icon: Graph,
    noun: "networks",
    empty: "No networks.",
    prune: "Remove unused networks",
    pruneDescription: (rows) =>
      `Deletes the networks no container uses (${unusedSummary(rows, "networks")}).`,
  },
};

function pruneToast(kind: DockerListKind, removed: number, reclaimed: number) {
  const noun = COPY[kind].noun;
  if (removed === 0) {
    toast.info(`No unused ${noun} to remove.`);
    return;
  }
  const freed = reclaimed > 0 ? `, freed ${dockerSize(reclaimed)}` : "";
  toast.success(`Removed ${removed} ${removed === 1 ? noun.slice(0, -1) : noun}${freed}.`);
}

function Row({ row, onRemove }: { row: ResourceRow; onRemove: () => void }) {
  return (
    <div className="group flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-bg-hover">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-ui-sm font-medium text-fg-default" title={row.title}>
            {row.title}
          </span>
          {row.size !== null && (
            <span className="shrink-0 text-ui-xs text-fg-muted tabular-nums">
              {dockerSize(row.size)}
            </span>
          )}
        </div>
        <span className="truncate font-mono text-ui-xs text-fg-subtle" title={row.detail}>
          {row.detail}
        </span>
        <span className="truncate text-ui-xs text-fg-muted" title={row.containers.join(", ")}>
          {usedBy(row.containers)}
        </span>
      </div>
      <IconButton
        icon={Trash}
        size="sm"
        label={row.locked ?? "Remove"}
        disabled={row.locked !== null}
        onClick={onRemove}
        className="text-fg-muted"
      />
    </div>
  );
}

/** The images, volumes or networks of the engine, with remove and prune. */
export function DockerResourceView({ kind }: { kind: DockerListKind }) {
  const { images, volumes, networks, loading, load, remove, prune } = useDockerResources(
    useShallow((s) => ({
      images: s.images,
      volumes: s.volumes,
      networks: s.networks,
      loading: s.loading,
      load: s.load,
      remove: s.remove,
      prune: s.prune,
    })),
  );
  const [confirm, setConfirm] = useState<DockerConfirmRequest | null>(null);
  const [pruning, setPruning] = useState(false);

  useEffect(() => {
    void load(kind);
  }, [kind, load]);

  const rows =
    kind === "image"
      ? images.map(imageRow)
      : kind === "volume"
        ? volumes.map(volumeRow)
        : networks.map(networkRow);
  const copy = COPY[kind];

  const askRemove = (row: ResourceRow) =>
    setConfirm({
      title: `Remove ${row.title}?`,
      description: row.remove,
      action: "Remove",
      run: () => void remove(kind, row.id),
    });

  const askPrune = () =>
    setConfirm({
      title: `${copy.prune}?`,
      description: copy.pruneDescription(rows),
      action: "Remove",
      run: () => {
        setPruning(true);
        void prune(kind)
          .then((result) => {
            if (result) pruneToast(kind, result.removed.length, result.space_reclaimed);
          })
          .finally(() => setPruning(false));
      },
    });

  if (loading === kind && rows.length === 0) {
    return (
      <div className="flex items-center justify-center py-6">
        <Spinner size={18} className="animate-spin text-fg-muted" />
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between px-1">
        <span className="text-ui-xs whitespace-nowrap text-fg-muted">
          {rows.length} {rows.length === 1 ? copy.noun.slice(0, -1) : copy.noun}
        </span>
        <Button
          variant="ghost"
          size="xs"
          disabled={pruning || rows.length === 0}
          onClick={askPrune}
          title={copy.prune}
          className="px-1.5 font-normal"
        >
          {pruning ? <Spinner size={11} className="animate-spin" /> : <Broom size={11} />}
          Prune unused
        </Button>
      </div>
      {rows.length === 0 ? (
        <PanelEmptyState icon={copy.icon} title={copy.empty} className="py-4" />
      ) : (
        <div className="space-y-0.5">
          {rows.map((row) => (
            <Row key={row.id} row={row} onRemove={() => askRemove(row)} />
          ))}
        </div>
      )}
      <ConfirmDockerAction request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
