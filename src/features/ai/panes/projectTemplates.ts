import { useEffect, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";

import { errorText } from "@/shared/lib/errorText";
import { useFolderTrustStore } from "@/shared/stores/workspaceSettings/trust";

import { useLayoutPresetsStore, type LayoutPreset } from "./layoutPresets";
import {
  parseTemplateFile,
  serializeTemplateFile,
  templateFileName,
  type TemplateFile,
} from "./templateFile";

/** A layout anyone who opens the project gets, from `.pragma/layouts`. */
export interface ProjectTemplate extends LayoutPreset {
  fileName: string;
}

interface TemplateIssue {
  fileName: string;
  error: string;
}

interface ProjectTemplates {
  templates: ProjectTemplate[];
  issues: TemplateIssue[];
}

interface ProjectTemplatesState {
  byRoot: Record<string, ProjectTemplates>;
  load: (rootPath: string) => Promise<void>;
  /** Writes the template; `replaces` is the file it had before, which a rename removes. */
  save: (rootPath: string, template: TemplateFile, replaces?: string) => Promise<string>;
  remove: (rootPath: string, fileName: string) => Promise<void>;
}

const NONE: ProjectTemplates = { templates: [], issues: [] };

function layoutsDir(rootPath: string): string {
  return `${rootPath.replace(/[\\/]+$/, "")}/.pragma/layouts`;
}

async function readTemplates(rootPath: string): Promise<ProjectTemplates> {
  let entries: { path: string; name: string; is_file: boolean }[];
  try {
    entries = await invoke("list_directory", { path: layoutsDir(rootPath) });
  } catch {
    return NONE;
  }
  const result: ProjectTemplates = { templates: [], issues: [] };
  for (const { path, name, is_file } of entries) {
    if (!is_file || !name.endsWith(".json")) continue;
    try {
      const { content } = await invoke<{ content: string }>("read_text_file", { path });
      result.templates.push({
        id: `project:${name}`,
        fileName: name,
        ...parseTemplateFile(content),
      });
    } catch (err) {
      result.issues.push({ fileName: name, error: errorText(err) });
    }
  }
  return result;
}

export const useProjectTemplatesStore = create<ProjectTemplatesState>()((set, get) => ({
  byRoot: {},
  load: async (rootPath) => {
    const templates = await readTemplates(rootPath);
    set((state) => ({ byRoot: { ...state.byRoot, [rootPath]: templates } }));
  },
  save: async (rootPath, template, replaces) => {
    const fileName = templateFileName(template.name);
    const taken = get().byRoot[rootPath]?.templates.some((item) => item.fileName === fileName);
    if (taken && fileName !== replaces) {
      throw new Error(`The project already has a layout named "${template.name}"`);
    }
    const dir = layoutsDir(rootPath);
    // The folder may exist already; a real failure surfaces on the write below.
    await invoke("create_directory", { path: dir }).catch(() => {});
    await invoke("write_text_file", {
      path: `${dir}/${fileName}`,
      content: serializeTemplateFile(template),
    });
    if (replaces && replaces !== fileName) {
      await invoke("delete_file", { path: `${dir}/${replaces}` });
    }
    await get().load(rootPath);
    return `project:${fileName}`;
  },
  remove: async (rootPath, fileName) => {
    await invoke("delete_file", { path: `${layoutsDir(rootPath)}/${fileName}` });
    await get().load(rootPath);
  },
}));

/** The user's layouts and the project's; those of a folder that is not trusted stay out. */
export function useLayoutTemplates(rootPath: string | null): {
  own: LayoutPreset[];
  project: ProjectTemplate[];
  issues: TemplateIssue[];
} {
  const own = useLayoutPresetsStore((state) => state.presets);
  const trusted = useFolderTrustStore((state) => state.rootPath === rootPath && state.trusted);
  const loaded = useProjectTemplatesStore((state) =>
    rootPath ? state.byRoot[rootPath] : undefined,
  );

  useEffect(() => {
    if (rootPath && trusted) void useProjectTemplatesStore.getState().load(rootPath);
  }, [rootPath, trusted]);

  return useMemo(() => {
    const { templates, issues } = (trusted && loaded) || NONE;
    return { own, project: templates, issues };
  }, [loaded, own, trusted]);
}
