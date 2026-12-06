// Stencil Studio's library as the page sees it (server/library.ts, docs/adr/0031-stencil-studio.md).

export const LIBRARY_ENDPOINT = "/api/library";

export type LibraryStatus = {
  /** The open library folder; null when none could be opened. */
  path: string | null;
  /** Where the app keeps its library unless the user chose another folder. */
  defaultPath: string;
  isDefault: boolean;
  /** Why no library is open (a missing folder, a failed first start); null when one is. */
  problem: string | null;
};

async function call(url: string, init?: RequestInit): Promise<LibraryStatus> {
  const r = await fetch(url, init);
  const body = (await r.json().catch(() => null)) as (LibraryStatus & { error?: string }) | null;
  if (!r.ok || !body) throw new Error(body?.error ?? `HTTP ${r.status}`);
  return body;
}

export function libraryStatus(): Promise<LibraryStatus> {
  return call(LIBRARY_ENDPOINT);
}

/** Opens the library in `path`, or starts a new one there when the folder is empty or new. */
export function openLibraryFolder(path: string): Promise<LibraryStatus> {
  return call(`${LIBRARY_ENDPOINT}/use`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
}

export function resetLibrary(): Promise<LibraryStatus> {
  return call(`${LIBRARY_ENDPOINT}/reset`, { method: "POST" });
}
