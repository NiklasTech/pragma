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

/** The first letter of a folder's name, for the small square mark of a space. */
export function FolderInitial({ path }: { path: string }) {
  return useFolderLabel(path).name.charAt(0).toUpperCase();
}
