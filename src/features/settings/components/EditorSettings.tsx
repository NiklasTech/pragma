"use client";

import { useShallow } from "zustand/react/shallow";
import { Badge } from "@/shared/components/ui/badge";
import { Input } from "@/shared/components/ui/input";
import { Switch } from "@/shared/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { useSettingsStore, type AutoSave } from "@/shared/stores/settings";
import { FontSelect } from "./FontSelect";
import { EditorDisplaySettings } from "./EditorDisplaySettings";
import { SettingSection } from "./ui/SettingSection";
import { WorkspaceOverrideNotice } from "./project/WorkspaceOverrideNotice";
import { SettingRow } from "./ui/SettingRow";

const AUTO_SAVE_LABELS: Record<AutoSave, string> = {
  off: "Off",
  onFocusChange: "On focus change",
  afterDelay: "After delay",
};

export function EditorSettings() {
  const { editor, setEditorSettings } = useSettingsStore(
    useShallow((s) => ({ editor: s.editor, setEditorSettings: s.setEditorSettings })),
  );

  return (
    <div className="flex flex-col gap-2">
      <WorkspaceOverrideNotice section="editor" />
      <SettingSection title="Text">
        <SettingRow
          label="Font size"
          description="Editor font size in pixels"
          control={
            <Input
              type="number"
              min={8}
              max={32}
              value={editor.fontSize}
              onChange={(e) => setEditorSettings({ fontSize: Number(e.target.value) })}
              className="max-w-[180px]"
            />
          }
        />
        <SettingRow
          label="Font family"
          description="Monospace font for the editor"
          control={
            <FontSelect
              value={{ fontId: editor.fontId, fontFamily: editor.fontFamily }}
              onChange={(v) => setEditorSettings({ fontId: v.fontId, fontFamily: v.fontFamily })}
            />
          }
        />
        <SettingRow
          label="Tab size"
          description="Number of spaces per tab"
          control={
            <Input
              type="number"
              min={1}
              max={8}
              value={editor.tabSize}
              onChange={(e) => setEditorSettings({ tabSize: Number(e.target.value) })}
              className="max-w-[180px]"
            />
          }
        />
        <SettingRow
          label="Insert spaces"
          description="Use spaces instead of tabs"
          control={
            <Switch
              checked={editor.insertSpaces}
              onCheckedChange={(v) => setEditorSettings({ insertSpaces: v })}
            />
          }
        />
        <SettingRow
          label="Word wrap"
          description="Wrap long lines to fit the viewport"
          control={
            <Switch
              checked={editor.wordWrap}
              onCheckedChange={(v) => setEditorSettings({ wordWrap: v })}
            />
          }
        />
      </SettingSection>

      <EditorDisplaySettings />

      <SettingSection title="Behavior">
        <SettingRow
          label="Vim mode"
          description="Modal keybindings for the editor"
          control={
            <div className="flex items-center gap-2">
              <Badge variant="warning">experimental</Badge>
              <Switch
                checked={editor.vimMode}
                onCheckedChange={(v) => setEditorSettings({ vimMode: v })}
              />
            </div>
          }
        />
        <SettingRow
          label="Auto save"
          description="Automatically save changed files"
          control={
            <Select
              value={editor.autoSave}
              onValueChange={(v) => setEditorSettings({ autoSave: v as AutoSave })}
            >
              <SelectTrigger className="max-w-[200px]">
                <SelectValue>{AUTO_SAVE_LABELS[editor.autoSave]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(AUTO_SAVE_LABELS) as AutoSave[]).map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {AUTO_SAVE_LABELS[mode]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
        {editor.autoSave === "afterDelay" && (
          <SettingRow
            label="Auto save delay"
            description="Milliseconds before auto save triggers"
            control={
              <Input
                type="number"
                min={100}
                step={100}
                value={editor.autoSaveDelay}
                onChange={(e) => setEditorSettings({ autoSaveDelay: Number(e.target.value) })}
                className="max-w-[180px]"
              />
            }
          />
        )}
        <SettingRow
          label="Format on save"
          description="Format with the language server when saving. Needs language servers turned on."
          control={
            <Switch
              checked={editor.formatOnSave}
              onCheckedChange={(v) => setEditorSettings({ formatOnSave: v })}
            />
          }
        />
        <SettingRow
          label="Trim trailing whitespace"
          description="Remove trailing spaces and tabs when saving"
          control={
            <Switch
              checked={editor.trimTrailingWhitespace}
              onCheckedChange={(v) => setEditorSettings({ trimTrailingWhitespace: v })}
            />
          }
        />
        <SettingRow
          label="Insert final newline"
          description="End the file with a newline when saving"
          control={
            <Switch
              checked={editor.insertFinalNewline}
              onCheckedChange={(v) => setEditorSettings({ insertFinalNewline: v })}
            />
          }
        />
        <SettingRow
          label="Sticky lines"
          description="Keep context lines visible while scrolling"
          control={
            <Switch
              checked={editor.stickyLines}
              onCheckedChange={(v) => setEditorSettings({ stickyLines: v })}
            />
          }
        />
        <SettingRow
          label="Line numbers"
          description="Show line numbers in the gutter"
          control={
            <Switch
              checked={editor.lineNumbers}
              onCheckedChange={(v) => setEditorSettings({ lineNumbers: v })}
            />
          }
        />
      </SettingSection>
    </div>
  );
}
