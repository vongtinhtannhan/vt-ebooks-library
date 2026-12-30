/**
 * Tauri's dialog plugin replaces window.confirm with an async function, so the
 * result must be awaited: a bare Promise is always truthy.
 */
export async function askConfirm(message: string): Promise<boolean> {
  return Boolean(await window.confirm(message));
}
