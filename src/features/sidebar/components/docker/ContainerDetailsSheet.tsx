import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CaretRight, Spinner } from "@phosphor-icons/react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/components/ui/collapsible";
import {
  OverlaySheet,
  OverlaySheetContent,
  OverlaySheetHeader,
  OverlaySheetTitle,
} from "@/shared/components/ui/overlay-sheet";
import { useDockerDetails, type ContainerRef } from "@/shared/stores/dockerDetails";
import { inspectFacts } from "./inspectFacts";

function Section({
  title,
  empty,
  children,
}: {
  title: string;
  empty: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-ui-xs font-semibold tracking-wider text-fg-muted uppercase">{title}</h3>
      {empty ? <p className="text-ui-sm text-fg-subtle">None</p> : children}
    </section>
  );
}

function Mono({ children }: { children: React.ReactNode }) {
  return <div className="font-mono text-ui-xs break-all text-fg-default">{children}</div>;
}

function Details({ container }: { container: ContainerRef }) {
  const [inspect, setInspect] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    invoke<unknown>("docker_inspect_container", { req: { id: container.id } })
      .then((value) => !cancelled && setInspect(value))
      .catch((err: unknown) => !cancelled && setError(String(err)));
    return () => {
      cancelled = true;
    };
  }, [container.id]);

  if (error) return <p className="px-5.5 text-ui-sm text-status-error">{error}</p>;
  if (inspect === null) {
    return (
      <div className="flex justify-center py-8">
        <Spinner size={18} className="animate-spin text-fg-muted" />
      </div>
    );
  }

  const facts = inspectFacts(inspect);
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-auto px-5.5 pb-5">
      <Section title="Environment" empty={facts.env.length === 0}>
        {facts.env.map((line) => (
          <Mono key={line}>{line}</Mono>
        ))}
      </Section>
      <Section title="Mounts" empty={facts.mounts.length === 0}>
        {facts.mounts.map((mount) => (
          <Mono key={`${mount.source}-${mount.destination}`}>
            {mount.source} → {mount.destination}
            <span className="text-fg-subtle">
              {" "}
              ({mount.kind}
              {mount.readOnly ? ", read-only" : ""})
            </span>
          </Mono>
        ))}
      </Section>
      <Section title="Networks" empty={facts.networks.length === 0}>
        {facts.networks.map((network) => (
          <Mono key={network.name}>
            {network.name}
            <span className="text-fg-subtle">
              {network.ip ? ` · ${network.ip}` : ""}
              {network.aliases.length > 0 ? ` · ${network.aliases.join(", ")}` : ""}
            </span>
          </Mono>
        ))}
      </Section>
      <Section title="Labels" empty={facts.labels.length === 0}>
        {facts.labels.map(([key, value]) => (
          <Mono key={key}>
            <span className="text-fg-muted">{key}</span>={value}
          </Mono>
        ))}
      </Section>
      <Collapsible>
        <CollapsibleTrigger className="group flex items-center gap-1 text-ui-xs font-semibold tracking-wider text-fg-muted uppercase hover:text-fg-default">
          <CaretRight
            size={11}
            className="transition-transform group-data-[panel-open]:rotate-90"
          />
          Inspect JSON
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre className="mt-2 overflow-auto rounded-md bg-bg-input p-3 font-mono text-ui-xs text-fg-default">
            {JSON.stringify(inspect, null, 2)}
          </pre>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/** Env, mounts, networks, labels and the inspect data of a container. */
export function ContainerDetailsSheet() {
  const container = useDockerDetails((s) => s.details);
  const showDetails = useDockerDetails((s) => s.showDetails);

  return (
    <OverlaySheet open={container !== null} onOpenChange={(open) => !open && showDetails(null)}>
      <OverlaySheetContent placement="right">
        <OverlaySheetHeader>
          <OverlaySheetTitle className="truncate">{container?.name ?? ""}</OverlaySheetTitle>
        </OverlaySheetHeader>
        {container && <Details key={container.id} container={container} />}
      </OverlaySheetContent>
    </OverlaySheet>
  );
}
