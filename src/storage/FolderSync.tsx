import { liveQuery } from "dexie";
import { useEffect, useRef, useState } from "react";
import { libraryBlob } from "./backup";
import { getActiveSessionId, listFolders, listNotes } from "./library-repository";

type Sync = { cancel: () => void; stop?: () => Promise<void> };

export function FolderSync({busy = false}: {busy?: boolean}) {
  const [message, setMessage] = useState("");
  const [state, setState] = useState<"idle" | "starting" | "running" | "stopping">("idle");
  const current = useRef<Sync | null>(null);
  useEffect(() => () => current.current?.cancel(), []);

  async function start() {
    const pick = (window as Window & {showDirectoryPicker?: (o: {mode: string}) => Promise<FileSystemDirectoryHandle>}).showDirectoryPicker;
    if (!pick) {
      setMessage("Folder access unavailable. Use Backup.");
      return;
    }
    const session = getActiveSessionId();
    let cancelled = false;
    let timer = 0;
    let previous: File | undefined;
    let writes = Promise.resolve();
    let revision = 0;
    let unsubscribe = () => {};
    function cancel() {
      cancelled = true;
      clearTimeout(timer);
      unsubscribe();
      current.current = null;
    }
    function fail() {
      if (cancelled) return;
      cancel();
      setState("idle");
      setMessage("Sync paused. Check permissions or external changes. Local notes kept.");
    }

    setState("starting");
    setMessage("");
    current.current = {cancel};
    try {
      const dir = await pick.call(window, {mode: "readwrite"});
      if (cancelled) return;
      const name = "Scribble-" + crypto.randomUUID().slice(0, 12) + ".anote";
      const handle = await dir.getFileHandle(name, {create: true});
      if (cancelled) return;

      async function write(version: number) {
        if (cancelled || version !== revision) return;
        if (session !== getActiveSessionId()) throw Error("Session changed");
        const data = await libraryBlob();
        if (cancelled) return;
        const writer = await handle.createWritable();
        try {
          const file = await handle.getFile();
          if (previous ? previous.size !== file.size || previous.lastModified !== file.lastModified : file.size !== 0) {
            throw Error("Conflict");
          }
          await writer.write(data);
          const latest = await handle.getFile();
          if (latest.lastModified !== file.lastModified || latest.size !== file.size) throw Error("Conflict");
          if (cancelled || session !== getActiveSessionId()) throw Error("Session changed");
          await writer.close();
          previous = await handle.getFile();
          if (!cancelled && version === revision) setMessage("Saved · " + name);
        } catch (error) {
          await writer.abort().catch(() => {});
          throw error;
        }
      }

      function schedule(final = false) {
        clearTimeout(timer);
        const version = ++revision;
        setMessage("Saving folder backup…");
        const enqueue = () => { writes = writes.then(() => write(version)).catch(fail); };
        if (final) enqueue();
        else timer = window.setTimeout(enqueue, 500);
      }
      // IndexedDB also notifies us about writes from other tabs. Only sync
      // when a note or folder visible to this session actually changed.
      let lastSnapshot = "";
      const subscription = liveQuery(() => Promise.all([listNotes(), listFolders()])).subscribe({
        next([notes, folders]) {
          const snapshot = JSON.stringify([
            notes.map(n => [n.id, n.updatedAt, n.folderId]),
            folders.map(f => [f.id, f.name, f.parentId]),
          ]);
          if (snapshot === lastSnapshot) return;
          lastSnapshot = snapshot;
          schedule();
        },
        error: fail,
      });
      unsubscribe = () => subscription.unsubscribe();
      current.current = {
        cancel,
        async stop() {
          setState("stopping");
          unsubscribe();
          // The most recent database commit may not have reached liveQuery yet.
          schedule(true);
          await writes;
          if (cancelled) return;
          cancel();
          setState("idle");
          setMessage("Backup saved. Sync stopped.");
        },
      };
      setState("running");
    } catch (error) {
      if (cancelled) return;
      cancel();
      setState("idle");
      if (!(error instanceof DOMException && error.name === "AbortError")) setMessage("Folder unavailable. Local notes kept.");
    }
  }

  return <div className="sync-control">
    <button disabled={busy || state === "starting" || state === "stopping"}
      title="One-way library backup while Scribble is open. Creates a new file each session."
      onClick={() => { if (state === "running") void current.current?.stop?.(); else void start(); }}>
      {state === "running" || state === "stopping" ? "Stop folder sync" : "Sync library to folder"}
    </button>
    {message && <small role="status">{message}</small>}
  </div>;
}
