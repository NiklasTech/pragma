import { useFolderLabel } from "@/shared/stores/folderStates";

/** A folder's name; a worktree shows its repository with the branch behind it. */
export function FolderName({ path }: { path: string }) {
  const { name, detail } = useFolderLabel(path);
  return (
    <>
      <span className="min-w-0 truncate">{name}</span>
      {detail && (
        <span className="min-w-0 shrink-[3] truncate text-ui-2xs font-normal text-fg-subtle">
          {detail}
        </span>
      )}
    </>
  );
}
