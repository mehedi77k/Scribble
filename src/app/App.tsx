import {NotebookTools} from "./NotebookTools";
import {getNote} from "../storage/library-repository";
import type {SearchHit} from "../storage/notebook-tools";
import {WorkspaceHelp,useDialogKeys} from "./WorkspaceHelp";
import {FolderSync} from "../storage/FolderSync";
import { Icon } from "../Icon";
import { openPdf } from "../boot";
import { downloadNote, backupLibrary, restoreLibrary, folderBackup } from "../storage/backup";
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import {
  createFolder,
  createNote,
  deleteFolder,
  listFolders,
  listNotes,
  moveFolder,
  moveNote,
  permanentlyDeleteNote,
  renameFolder,
  restoreNote,
  setPdfCurrentPage,
  changeSheet,
  setFavorite,
  trashNote,
  updateNoteMetadata,
  initializeSession,
  markSessionClosed,
  maintainSession,
  removeExpiredSessionNotes,
} from "../storage/library-repository";
import { libraryDb } from "../storage/library-db";
import { migrateLegacyWorkspace } from "../storage/legacy-migration";
import type { FolderRecord, NoteRecord } from "../domain/models";
import { CanvasEditor } from "../features/editor/CanvasEditor";

const ACTIVE_NOTE_KEY = "engineering-academic-active-note-v1";
const sessionNotice = "New notes are temporary. Restore this tab within 5 minutes or keep a backup. Older notes are preserved.";
const RECENT_LIMIT = 5;

type Scope = "all" | "favorites" | "recent" | "trash" | `folder:${string}`;
type SaveState = "loading" | "saving" | "saved" | "offline" | "failed";
type FolderDialogState =
  | { kind: "create"; parentId: string | null }
  | { kind: "rename"; folderId: string }
  | { kind: "move"; folderId: string };

const THEMES = [
  { id: "clean-light", label: "Clean Light", dark: false },
  { id: "midnight", label: "Midnight", dark: true },
  { id: "obsidian", label: "Obsidian", dark: true },
  { id: "nordic", label: "Nordic Slate", dark: true },
  { id: "warm", label: "Warm Charcoal", dark: true },
  { id: "blueprint", label: "Blueprint", dark: true },
] as const;

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : "The library operation failed.";
}

function getDescendants(folders: FolderRecord[], rootId: string): Set<string> {
  const descendants = new Set<string>();
  const pending = [rootId];
  while (pending.length) {
    const parentId = pending.pop()!;
    folders.forEach(folder => {
      if (folder.parentId === parentId && !descendants.has(folder.id)) {
        descendants.add(folder.id);
        pending.push(folder.id);
      }
    });
  }
  return descendants;
}

function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(timestamp);
}

export function App() {
  useDialogKeys();
  const [initialized, setInitialized] = useState(false);
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [scope, setScope] = useState<Scope>("all");
  const [warning,setWarning]=useState("");
  const [theme,setTheme]=useState(()=>localStorage.getItem("scribble-theme")||
    (localStorage.getItem("workspace-theme")==="light"?"clean-light":"midnight"));
  const dark=THEMES.find(item=>item.id===theme)?.dark ?? true;
  const [sidebar,setSidebar]=useState(()=>window.innerWidth>=960 && localStorage.getItem("scribble-sidebar")!=="closed");
  const [filter,setFilter]=useState("");
  const [pinned,setPinned]=useState(false);
  const [view, setView] = useState<"library" | "editor">("library");
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [focus,setFocus]=useState<{x:number;y:number;nonce:number}>();
  const openResult=async(hit:SearchHit)=>{
    const note=await getNote(hit.id);
    if(!note||note.trashedAt!==null)throw Error("Linked note unavailable in this session.");
    const page=hit.uid?(note.document.sheets?.findIndex(s=>s.uid===hit.uid)??-1)+1:hit.page;
    if(!page)throw Error("Linked page was removed.");
    if(note.document.pdf)await setPdfCurrentPage(note.id,page);
    else if(note.document.sheets)await changeSheet(note.id,"jump:"+page);
    await refreshLibrary();
    const current=await getNote(note.id);
    if(current)openCanvas(current);
    setFocus(previous=>({x:hit.x??0,y:hit.y??0,nonce:(previous?.nonce??0)+1}));
  };
  const [sortBy, setSortBy] = useState<"updatedAt" | "createdAt" | "title">("updatedAt");
  const [saveState, setSaveState] = useState<SaveState>("loading");
  const [online, setOnline] = useState(navigator.onLine);
  const [error, setError] = useState<string | null>(null);
  const [folderDialog, setFolderDialog] = useState<FolderDialogState | null>(null);
  const [folderName, setFolderName] = useState("");
  const [folderDestination, setFolderDestination] = useState("");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteTags, setNoteTags] = useState("");

  const refreshLibrary = async () => {
    const [nextNotes, nextFolders] = await Promise.all([listNotes(), listFolders()]);
    setNotes(nextNotes);
    setFolders(nextFolders);
    return { nextNotes, nextFolders };
  };

  useEffect(() => {
    let cancelled = false;
    let running = false;
    let ready = false;
    const initialize = async () => {
      try {
        await libraryDb.open();
        const direct = !history.state?.scribbleLibrary;
        const prepare = async () => {
          if (cancelled) return;
          await initializeSession();
          await migrateLegacyWorkspace().catch(err => setWarning(messageFor(err)));
          await removeExpiredSessionNotes();
          if (direct && !cancelled && !(await listNotes()).length) {
            await createNote("Quick Note");
          }
        };
        if (navigator.locks) await navigator.locks.request("scribble-initialize", prepare);
        else await prepare();
        if (cancelled) return;
        ready = true;
        const [nextNotes, nextFolders] = await Promise.all([listNotes(), listFolders()]);
        if (cancelled) return;
        setNotes(nextNotes);
        setFolders(nextFolders);
        setInitialized(true);
        const availableNotes = nextNotes.filter(note => note.trashedAt === null);
        const storedActiveId = sessionStorage.getItem(ACTIVE_NOTE_KEY);
        const nextActive = availableNotes.find(note => note.id === storedActiveId) ?? availableNotes[0];
        setActiveNoteId(nextActive?.id ?? null);
        if(direct && nextActive)setView("editor");
        setNoteTitle(nextActive?.title ?? "");
        setNoteTags(nextActive?.tags.join(", ") ?? "");
        setSaveState(navigator.onLine ? "saved" : "offline");
      } catch (initializationError) {
        if (cancelled) return;
        setError(messageFor(initializationError));
        setSaveState("failed");
      }
    };
    const onWarning=(e:Event)=>setWarning((e as CustomEvent<string>).detail);
    window.addEventListener("scribble-mirror-warning",onWarning);
    void initialize();
    const checkSession = async () => {
      if (cancelled || running || !ready) return;
      running = true;
      try {
        if (!await maintainSession() && !cancelled) location.reload();
      } catch (err) {
        if (!cancelled) setWarning(messageFor(err));
      } finally { running = false; }
    };
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };
    const hide = () => {
      ready = false;
      markSessionClosed();
    };
    const tick = window.setInterval(checkSession, 30_000);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", checkSession);
    const handleOnline = () => {
      void checkSession();
      setOnline(true);
      setSaveState(current => current === "failed" ? current : "saved");
    };
    const handleOffline = () => {
      setOnline(false);
      setSaveState(current => current === "failed" ? current : "offline");
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      cancelled = true;
      clearInterval(tick);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", checkSession);
      window.removeEventListener("scribble-mirror-warning",onWarning);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const activeNote = notes.find(note => note.id === activeNoteId) ?? null;
  const selectNote = (note: NoteRecord | null) => {
    setActiveNoteId(note?.id ?? null);
    setNoteTitle(note?.title ?? "");
    setNoteTags(note?.tags.join(", ") ?? "");
    if (note && note.trashedAt === null) {
      try {
        sessionStorage.setItem(ACTIVE_NOTE_KEY, note.id);
      } catch (storageError) {
        console.error("Could not persist the active note selection.", storageError);
      }
    }
  };
  const visibleNotes = useMemo(() => {
    let candidates = notes;
    if (scope === "trash") {
      candidates = candidates.filter(note => note.trashedAt !== null);
    } else {
      candidates = candidates.filter(note => note.trashedAt === null);
      if (scope === "favorites") candidates = candidates.filter(note => note.favorite);
      if (scope.startsWith("folder:")) {
        const folderId = scope.slice("folder:".length);
        const includedFolders = getDescendants(folders, folderId);
        includedFolders.add(folderId);
        candidates = candidates.filter(note => note.folderId && includedFolders.has(note.folderId));
      }
    }
    const query = search.trim().toLocaleLowerCase();
    if (query) {
      candidates = candidates.filter(note =>
        note.title.toLocaleLowerCase().includes(query) ||
        note.tags.some(tag => tag.toLocaleLowerCase().includes(query)),
      );
    }
    const sorted = [...candidates].sort((first, second) => {
      if (sortBy === "title") return first.title.localeCompare(second.title);
      return second[sortBy] - first[sortBy];
    });
    return scope === "recent" ? sorted.slice(0, RECENT_LIMIT) : sorted;
  }, [folders, notes, scope, search, sortBy]);

  const recentNotes = useMemo(() =>
    [...notes]
      .filter(note => note.trashedAt === null)
      .sort((first, second) => second.updatedAt - first.updatedAt)
      .slice(0, RECENT_LIMIT),
  [notes]);

  const runAction = async (action: () => Promise<void>) => {
    setError(null);
    setSaveState("saving");
    try {
      await action();
      await refreshLibrary();
      setSaveState(online ? "saved" : "offline");
    } catch (actionError) {
      setError(messageFor(actionError));
      setSaveState("failed");
    }
  };

  const handleCreateNote = async () => {
    setError(null);
    setSaveState("saving");
    try {
      const folderId = scope.startsWith("folder:") ? scope.slice("folder:".length) : null;
      const note = await createNote(`Note ${notes.length + 1}`, folderId);
      await refreshLibrary();
      selectNote(note);
      setScope(folderId ? `folder:${folderId}` : "all");
      setSaveState(online ? "saved" : "offline");
    } catch (actionError) {
      setError(messageFor(actionError));
      setSaveState("failed");
    }
  };

  const handleSaveDetails = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeNote) return;
    await runAction(() => updateNoteMetadata(activeNote.id, {
      title: noteTitle,
      tags: noteTags.split(","),
    }));
  };

  const openFolderDialog = (nextDialog: FolderDialogState) => {
    setFolderDialog(nextDialog);
    setError(null);
    if (nextDialog.kind === "rename") {
      setFolderName(folders.find(folder => folder.id === nextDialog.folderId)?.name ?? "");
    } else if (nextDialog.kind === "create") {
      setFolderName("");
    }
    setFolderDestination("");
  };

  const handleFolderDialogSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!folderDialog) return;
    const dialog = folderDialog;
    setSaveState("saving");
    setError(null);
    try {
      if (dialog.kind === "create") {
        const folder = await createFolder(folderName, dialog.parentId);
        await refreshLibrary();
        setScope(`folder:${folder.id}`);
      } else if (dialog.kind === "rename") {
        await renameFolder(dialog.folderId, folderName);
        await refreshLibrary();
      } else {
        await moveFolder(dialog.folderId, folderDestination || null);
        await refreshLibrary();
      }
      setSaveState(online ? "saved" : "offline");
      setFolderDialog(null);
    } catch (actionError) {
      setError(messageFor(actionError));
      setSaveState("failed");
    }
  };

  const handleMoveNote = async (noteId: string, folderId: string) => {
    await runAction(() => moveNote(noteId, folderId || null));
  };

  const handleTrashNote = async (note: NoteRecord) => {
    if (!window.confirm(`Move "${note.title}" to Trash? You can restore it later.`)) return;
    await runAction(async () => {
      await trashNote(note.id);
      if (activeNoteId === note.id) {
        const replacement = notes.find(candidate => candidate.id !== note.id && candidate.trashedAt === null);
        selectNote(replacement ?? null);
      }
    });
  };

  const handlePermanentlyDelete = async (note: NoteRecord) => {
    if (!window.confirm(`Permanently delete "${note.title}"? This cannot be undone.`)) return;
    await runAction(async () => {
      await permanentlyDeleteNote(note.id);
      if (activeNoteId === note.id) selectNote(null);
    });
  };

  const openCanvas = (note: NoteRecord) => {
    selectNote(note);
    setView("editor");
    if(window.innerWidth<960)setSidebar(false);
    setError(null);
  };

  useEffect(()=>{
    const breakpoint=window.matchMedia?.("(min-width:960px)");
    const resize=()=>setSidebar(Boolean(breakpoint?.matches) && localStorage.getItem("scribble-sidebar")!=="closed");
    breakpoint?.addEventListener("change",resize);
    const key=(event:KeyboardEvent)=>{
      if(event.ctrlKey || event.altKey || event.metaKey || event.target instanceof HTMLElement && event.target.closest("input,textarea,select,[contenteditable]"))return;
      if(event.key.toLowerCase()==="b")setSidebar(open=>!open);
      if(event.key==="Escape" && window.innerWidth<960)setSidebar(false);
    };
    window.addEventListener("keydown",key);
    return ()=>{window.removeEventListener("keydown",key);breakpoint?.removeEventListener("change",resize);};
  },[]);
  const [importing,setImporting]=useState<{cancel:()=>void;status:string}|null>(null);
  const [accent,setAccent]=useState(()=>localStorage.getItem("scribble-accent")||"sky");
  const importPdf=async(file:File)=>{
    if(file.size>100*1024*1024)throw new Error("PDF files must be 100 MB or smaller.");
    let cancelled=false,task:ReturnType<typeof openPdf>|undefined;
    const cancel=()=>{cancelled=true;void task?.destroy();};
    setImporting({cancel,status:"Reading PDF…"});
    try{
      const data=await file.arrayBuffer();if(cancelled)return;
      task=openPdf(data);
      setImporting({cancel,status:"Checking pages…"});
      const pdf=await task.promise;
      if(cancelled)return;
      setImporting(null);
      if(pdf.numPages>2000)throw new Error("The PDF exceeds 2,000 pages.");
      const folder=scope.startsWith("folder:")?scope.slice(7):null;
      const note=await createNote(file.name.replace(/\.pdf$/i,"").trim().slice(0,60)||"PDF",folder,{file,pageCount:pdf.numPages});
      await refreshLibrary();
      openCanvas(note);
      if(window.innerWidth<960)setSidebar(false);
    }catch(e){if(!cancelled)throw e;}finally{setImporting(null);await task?.destroy();}
  };
  const handlePdfPageChange = async (noteId: string, pageNumber: number) => {
    setSaveState("saving");
    setError(null);
    try {
      const syncError = await setPdfCurrentPage(noteId, pageNumber);
      await refreshLibrary();
      setSaveState(online ? "saved" : "offline");
      if (syncError) setError(syncError);
    } catch (pageError) {
      setError(messageFor(pageError));
      setSaveState("failed");
    }
  };

  const renderFolder = (folder: FolderRecord, depth = 0): ReactNode => {
    const children = folders
      .filter(candidate => candidate.parentId === folder.id)
      .sort((first, second) => first.name.localeCompare(second.name));
    const isSelected = scope === `folder:${folder.id}`;
    return (
      <li key={folder.id}>
        <div className={`folder-row${isSelected ? " selected" : ""}`} style={{ "--depth": depth } as CSSProperties}>
          <button
            className="folder-select"
            type="button"
            aria-current={isSelected ? "page" : undefined}
            onClick={() => setScope(`folder:${folder.id}`)}
          >
            <span aria-hidden="true">▱</span>
            <span>{folder.name}</span>
          </button>
          <div className="folder-actions">
            <button type="button" aria-label={`Add subfolder to ${folder.name}`} title="Add subfolder"
              onClick={() => openFolderDialog({ kind: "create", parentId: folder.id })}>+</button>
            <button type="button" aria-label={`Rename ${folder.name}`} title="Rename folder"
              onClick={() => openFolderDialog({ kind: "rename", folderId: folder.id })}>✎</button>
            <button type="button" aria-label={`Move ${folder.name}`} title="Move folder"
              onClick={() => openFolderDialog({ kind: "move", folderId: folder.id })}>↗</button>
            <button type="button" aria-label={`Delete ${folder.name}`} title="Delete folder"
              onClick={() => void runAction(() => deleteFolder(folder.id))}>×</button>
          </div>
        </div>
        {children.length > 0 && <ul className="folder-children">{children.map(child => renderFolder(child, depth + 1))}</ul>}
      </li>
    );
  };

  const destinationOptions = folderDialog?.kind === "move"
    ? folders.filter(folder =>
        folder.id !== folderDialog.folderId &&
        !getDescendants(folders, folderDialog.folderId).has(folder.id),
      )
    : folders;

  const studio=view==="editor" && !!activeNote;
  const busy=saveState==="saving";
  const [blocked,setBlocked]=useState(false);
  const goLibrary = () => {
    if (busy || blocked) return;
    history.replaceState({ ...history.state, scribbleLibrary: true }, "");
    setScope("all");
    setSearch("");
    setView("library");
  };
  const toggleExplorer=()=>{
    if(window.innerWidth>=960)try{localStorage.setItem("scribble-sidebar",sidebar?"closed":"open");}catch{/* optional */}
    setSidebar(!sidebar);
  };
  const createAndOpen=()=>void runAction(async()=>{
    const folder=scope.startsWith("folder:")?scope.slice(7):null;
    const n=await createNote("Note "+(notes.length+1),folder);
    setFilter("");setPinned(false);openCanvas(n);
  });
  const currentScopeName = scope === "all" ? "All notes"
    : scope === "favorites" ? "Favorites"
      : scope === "recent" ? "Recent notes"
        : scope === "trash" ? "Trash"
          : folders.find(folder => folder.id === scope.slice("folder:".length))?.name ?? "Folder";

  if (!initialized) {
    if (!error) return null;
    return <main className="empty-state" role="alert">
      <p>{error}</p>
      <button className="primary-button" onClick={() => location.reload()}>Retry</button>
    </main>;
  }

  return (
    <div data-accent={accent} data-theme={theme} className={"library-app"+(dark?" night":"")+(studio?" studio":"")+(studio && sidebar?" explorer-open":"")}>
      {importing&&<div className="floating task-progress"><span role="status">{importing.status}</span><button onClick={importing.cancel}>Cancel import</button></div>}
      <input hidden id="workspace-pdf" type="file" accept=".pdf,application/pdf" aria-label="Choose PDF"
        onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file) void runAction(()=>importPdf(file));}}/>
      <header className="library-header">
        {studio && <button className="square menu-key" title="Toggle Explorer (B)" aria-label="Toggle Explorer" aria-expanded={sidebar} onClick={toggleExplorer}><Icon name="sidebar"/></button>}
        <a className="workspace-brand" href="/" aria-label="Scribble home" onClick={e=>{
          e.preventDefault();
          if(!studio && activeNote && !activeNote.trashedAt && !busy && !blocked){
            history.replaceState({ ...history.state, scribbleLibrary: false }, "");
            openCanvas(activeNote);
          }
        }}>
          <span className="ink-logo"><Icon name="brand"/></span><span>Scribble</span>
        </a>
        <div title={sessionNotice} className={`save-indicator ${saveState}`} role="status" aria-live="polite">
          <span aria-hidden="true" />
          {saveState === "loading" ? "Loading"
            : saveState === "saving" ? "Saving"
              : saveState === "failed" ? "Save failed"
                : saveState === "offline" || !online ? "Offline · saved locally" : activeNote?.sessionId ? "Saved in this tab" : "Saved"}
        </div>
        <button className="header-library-button theme-button" aria-label="Toggle dark mode" aria-pressed={dark}
          onClick={()=>{const next=dark?"clean-light":"midnight";setTheme(next);localStorage.setItem("scribble-theme",next);localStorage.setItem("workspace-theme",dark?"light":"dark");}} title="Switch light/dark theme"><Icon name={dark?"sun":"moon"}/></button>
      </header>

      {warning && <div className="mirror-alert" role="alert">{warning}<button onClick={()=>setWarning("")}>Dismiss</button></div>}
      <div className={`library-layout${view === "editor" ? " editor-open" : ""}`}>
          {studio && sidebar&&<button className="drawer-shade" aria-label="Close notes" onClick={toggleExplorer}/>}
          <aside className="explorer" hidden={!studio || !sidebar} aria-label="Explorer">
            {studio && <>
            <div className="explorer-title"><strong>Explorer</strong><button className="square" aria-label="Open library" title="Library & folders" disabled={busy||blocked} onClick={goLibrary}><Icon name="book"/></button></div>
            <div className="file-pair">
              <button className="new" aria-label="New note" disabled={busy||blocked} onClick={createAndOpen}><Icon name="plus"/>New note</button>
              <button disabled={busy||blocked} onClick={()=>document.getElementById("workspace-pdf")?.click()}><Icon name="file"/>Open PDF</button>
            </div>
            <label className="find-notes"><Icon name="search"/><input value={filter} type="search" aria-label="Find notes" placeholder="Search notes" onChange={e=>setFilter(e.target.value)}/></label>
            <div className="note-tabs">
              <button className={!pinned?"chosen":""} onClick={()=>setPinned(false)}>Recent</button>
              <button className={pinned?"chosen":""} onClick={()=>setPinned(true)}>Favorites</button>
            </div>
            <div className="explorer-list">
              {notes.filter(n=>!n.trashedAt && (!pinned||n.favorite) && [n.title,...n.tags].join(" ").toLowerCase().includes(filter.toLowerCase()))
                .sort((a,b)=>b.updatedAt-a.updatedAt).map(n=>
                <div key={n.id} className={"file-row"+(activeNoteId===n.id?" current":"")}>
                  <button disabled={busy||blocked} className="file-link" onClick={()=>openCanvas(n)}>
                    <Icon name="file"/><span><b>{n.title}</b><small>{n.document.pdf?"PDF":n.document.sheets?n.document.sheets.length+" pages":n.document.mode==="a4"?"A4":"Infinite"} · {formatDate(n.updatedAt)}</small></span>
                  </button>
                  <button className={"square"+(n.favorite?" starred":"")} aria-label={"Favorite "+n.title} aria-pressed={n.favorite} disabled={busy||blocked} onClick={()=>void runAction(()=>setFavorite(n.id,!n.favorite))}><Icon name="star"/></button>
                </div>)}
              <p className="no-match">No matching notes</p>
              {folders.length>0 && <details className="folder-menu"><summary>Folders ({folders.length})</summary>
                {folders.map(f=><button key={f.id} disabled={busy||blocked} onClick={()=>{setScope(`folder:${f.id}`);setSearch("");setView("library");}}><Icon name="folder"/>{f.name}</button>)}
              </details>}
            </div>
            </>}
            <footer>
              {studio && <>
              <label className="accent-picker">Theme<select aria-label="Theme" value={theme} onChange={e=>{setTheme(e.target.value);try{localStorage.setItem("scribble-theme",e.target.value);localStorage.setItem("workspace-theme",THEMES.find(item=>item.id===e.target.value)?.dark?"dark":"light");}catch{/* session */}}}>{THEMES.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
              <label className="accent-picker">Accent<select value={accent} onChange={e=>{setAccent(e.target.value);try{localStorage.setItem("scribble-accent",e.target.value);}catch{/* session */}}}><option value="sky">Sky</option><option value="mint">Mint</option><option value="violet">Violet</option><option value="amber">Amber</option></select></label>
              <WorkspaceHelp/>
              </>}
              <NotebookTools notes={notes} note={activeNote} busy={busy||blocked} onOpen={openResult} onRefresh={refreshLibrary}/>
              <FolderSync busy={busy || blocked}/>
              {studio && <>
              <button className="visit-library" disabled={busy||blocked} onClick={goLibrary}><Icon name="folder"/> Library &amp; folders <span>↗</span></button>
              <div className="file-pair"><button disabled={busy||blocked} onClick={()=>document.getElementById("restore-file")?.click()} title="Import GOAT Note, .anote or JSON"><Icon name="upload"/>Import</button>
              <button disabled={busy||blocked} onClick={()=>void runAction(backupLibrary)}><Icon name="download"/>Backup</button></div>
              <input id="restore-file" hidden type="file" accept=".anote,.json,.goatnote" onChange={e=>{
                const file=e.target.files?.[0];e.target.value="";
                if(file)void runAction(async()=>{const problem=await restoreLibrary(file);if(problem)setWarning(problem);});
              }}/>
              <button disabled={busy||blocked} className="visit-library" onClick={()=>activeNote && void runAction(()=>downloadNote(activeNote))}>Save a copy to device</button>
              <div className="storage-line" title={sessionNotice}><i/>New notes expire 5 min after closing</div>
              </>}
            </footer>
          </aside>
        {view === "library" && <aside className="library-sidebar" aria-label="Notebook library">
          <div className="sidebar-heading">
            <div>
              <p className="eyebrow" title={sessionNotice}>YOUR WORKSPACE</p>
              <h1>Library</h1>
            </div>
            <button className="primary-button compact" type="button" onClick={() => void handleCreateNote()}>
              + Note
            </button>
          </div>
          <button className="navigation-item" onClick={()=>document.getElementById("workspace-pdf")?.click()}>Open PDF</button>
          <details className="file-actions"><summary>JSON &amp; folder backup</summary>
            <button className="navigation-item" onClick={()=>void runAction(()=>backupLibrary(true))}>Export JSON</button>
            <button className="navigation-item" onClick={()=>document.getElementById("library-file")?.click()}>Import JSON</button>
            {[true,false].map(save=><button key={String(save)} className="navigation-item" onClick={()=>void runAction(async()=>{
              const warning=await folderBackup(save);if(warning)setError(warning);
            })}>{save?"Save to folder":"Load from folder"}</button>)}
          </details>
          <button className="navigation-item" onClick={() => void runAction(backupLibrary)}>Back up library</button>
          <button className="navigation-item" onClick={() => document.getElementById("library-file")?.click()}>Restore library</button>
          <input hidden id="library-file" type="file" accept=".anote,.json,.goatnote,application/json" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void runAction(async () => {
              const warning = await restoreLibrary(file);
              if (warning) setError(warning);
            });
          }} />
          <button className={`navigation-item${scope === "all" ? " active" : ""}`} type="button"
            onClick={() => setScope("all")}>All notes <span>{notes.filter(note => note.trashedAt === null).length}</span></button>
          <button className={`navigation-item${scope === "favorites" ? " active" : ""}`} type="button"
            onClick={() => setScope("favorites")}>Favorites</button>
          <button className={`navigation-item${scope === "recent" ? " active" : ""}`} type="button"
            onClick={() => setScope("recent")}>Recent</button>
          <button className={`navigation-item${scope === "trash" ? " active" : ""}`} type="button"
            onClick={() => setScope("trash")}>Trash <span>{notes.filter(note => note.trashedAt !== null).length}</span></button>

          <div className="folder-heading">
            <p className="eyebrow">FOLDERS</p>
            <button type="button" aria-label="Create folder" onClick={() => openFolderDialog({ kind: "create", parentId: null })}>+</button>
          </div>
          {folders.length
            ? <ul className="folder-tree">{folders.filter(folder => folder.parentId === null)
                .sort((first, second) => first.name.localeCompare(second.name))
                .map(folder => renderFolder(folder))}
              </ul>
            : <p className="muted small">Create folders to organize notes.</p>}

          <div className="recent-section">
            <p className="eyebrow">RECENT NOTES</p>
            {recentNotes.length
              ? recentNotes.map(note => (
                  <button className="recent-link" type="button" key={note.id}
                    onClick={() => { setScope("all"); selectNote(note); }}>
                    <span>{note.title}</span><time dateTime={new Date(note.updatedAt).toISOString()}>{formatDate(note.updatedAt)}</time>
                  </button>
                ))
              : <p className="muted small">Your recent notes will appear here.</p>}
          </div>
        </aside>}

        {view === "library" ? <main className="note-library" aria-label="Notes">
          <div className="library-title-row">
            <div>
              <p className="eyebrow">NOTEBOOK</p>
              <h2>{currentScopeName}</h2>
            </div>
            <button className="primary-button" type="button" onClick={() => void handleCreateNote()}>Create note</button>
          </div>
          <div className="library-controls">
            <label className="search-control">
              <span className="sr-only">Search notes by title or tag</span>
              <span aria-hidden="true">⌕</span>
              <input value={search} onChange={event => setSearch(event.target.value)}
                placeholder="Search titles and tags" />
            </label>
            <label className="sort-control">
              <span>Sort</span>
              <select aria-label="Sort notes" value={sortBy}
                onChange={event => setSortBy(event.target.value as typeof sortBy)}>
                <option value="updatedAt">Recently updated</option>
                <option value="createdAt">Date created</option>
                <option value="title">Title</option>
              </select>
            </label>
          </div>

          {error && <div className="error-banner" role="alert">{error}</div>}
          {saveState === "loading"
            ? <div className="empty-state"><h3>Loading your library…</h3></div>
            : visibleNotes.length
              ? <div className="note-list">
                  {visibleNotes.map(note => (
                    <article className={`note-card${note.id === activeNoteId ? " selected" : ""}`} key={note.id}>
                      <button className="note-card-main" type="button" onClick={() => selectNote(note)}>
                        <span className="note-icon" aria-hidden="true">▤</span>
                        <span className="note-card-copy">
                          <strong>{note.title}</strong>
                          <small>{note.document.elements.length} objects · Updated {formatDate(note.updatedAt)}</small>
                          {note.tags.length > 0 && <span className="tag-list">{note.tags.map(tag =>
                            <span className="tag" key={tag}>{tag}</span>)}</span>}
                        </span>
                      </button>
                      {note.trashedAt === null
                        ? <div className="note-card-actions">
                        <button type="button" className="open-note-button"
                          aria-label={`Open canvas: ${note.title}`} title="Open canvas"
                          onClick={() => openCanvas(note)}>Open</button>
                            <button type="button" className="icon-action" aria-label={`${note.favorite ? "Remove from" : "Add to"} favorites: ${note.title}`}
                              aria-pressed={note.favorite} onClick={() => void runAction(() => setFavorite(note.id, !note.favorite))}>
                              {note.favorite ? "★" : "☆"}
                            </button>
                            <label className="move-note-control">
                              <span className="sr-only">Move {note.title} to folder</span>
                              <select aria-label={`Move ${note.title} to folder`} value={note.folderId ?? ""}
                                onChange={event => void handleMoveNote(note.id, event.target.value)}>
                                <option value="">No folder</option>
                                {folders.map(folder => <option value={folder.id} key={folder.id}>{folder.name}</option>)}
                              </select>
                            </label>
                            <button type="button" className="icon-action" aria-label={`Move ${note.title} to Trash`}
                              onClick={() => void handleTrashNote(note)}>⌫</button>
                          </div>
                        : <div className="note-card-actions">
                            <button type="button" className="secondary-button" onClick={() => void runAction(() => restoreNote(note.id))}>Restore</button>
                            <button type="button" className="danger-button" onClick={() => void handlePermanentlyDelete(note)}>Delete forever</button>
                          </div>}
                    </article>
                  ))}
                </div>
              : <div className="empty-state">
                  <span aria-hidden="true">{scope === "trash" ? "♧" : "▤"}</span>
                  <h3>{search ? "No matching notes" : scope === "trash" ? "Trash is empty" : "Nothing here yet"}</h3>
                  <p>{search ? "Try another title or tag." : "Create a note or choose another library section."}</p>
                  {!search && scope !== "trash" &&
                    <button className="primary-button" type="button" onClick={() => void handleCreateNote()}>Create your first note</button>}
                </div>}
        </main> : <main className="canvas-workspace" aria-label="Note canvas workspace">
          {activeNote
            ? <>
                <div className="document-title">
                  <h2><button title="Rename note" disabled={busy||blocked} onClick={()=>{
                    const title=window.prompt("Note title",activeNote.title);
                    if(title?.trim())void runAction(async()=>{await updateNoteMetadata(activeNote.id,{title});setNoteTitle(title.trim());});
                  }}>{activeNote.title}</button></h2><Icon name="pen"/>
                </div>
                {error && <div className="error-banner" role="alert">{error}</div>}
                <CanvasEditor
                  key={`${activeNote.id}:${activeNote.document.pdf?.currentPage ?? activeNote.document.sheets?.[(activeNote.document.sheetNumber??1)-1]?.uid ?? activeNote.document.sheetNumber ?? 1}:${activeNote.document.sheetNumber??1}`}
                  focus={focus}
                  linkNotes={notes.filter(n=>n.trashedAt===null)}
                  hasDeleted={!!activeNote.document.removedPage}
                  dark={dark}
                  noteId={activeNote.id}
                  mmScale={activeNote.document.pdf?activeNote.document.pdf.scales?.[activeNote.document.pdf.currentPage]:activeNote.document.sheets?activeNote.document.sheets[(activeNote.document.sheetNumber??1)-1]?.mmScale:activeNote.document.mmScale}
                  title={activeNote.title}
                  mode={activeNote.document.mode}
                  pageNumber={activeNote.document.pdf?.currentPage ?? activeNote.document.sheetNumber ?? 1}
                  initialElements={activeNote.document.elements}
                  pdf={activeNote.document.pdf}
                  sheets={activeNote.document.sheets}
                  onSheet={async action => {
                    try { await changeSheet(activeNote.id, action,action==="delete"||action==="restore"||action.startsWith("layout:")?activeNote.updatedAt:undefined); }
                    catch (err) { setError(messageFor(err)); }
                    finally { await refreshLibrary(); }
                  }}
                  onPdfPageChange={pageNumber => handlePdfPageChange(activeNote.id, pageNumber)}
                  onSaved={refreshLibrary}
                  onSaveStatus={(status, message) => {
                    setBlocked(status==="failed");
                    setSaveState(status);
                    if (status === "saved") setError(null);
                    if (status === "failed" && !message) setError("Canvas save failed.");
                  }}
                />
              </>
            : <div className="empty-state"><h3>Select or create a note first</h3></div>}
        </main>}

        {view === "library" && <aside className="inspector-panel" aria-label="Note inspector">
          {activeNote && activeNote.trashedAt === null
            ? <>
                <p className="eyebrow">NOTE DETAILS</p>
                <h2>Inspector</h2>
                <form className="inspector-form" onSubmit={handleSaveDetails}>
                  <label>Title
                    <input value={noteTitle} maxLength={60} onChange={event => setNoteTitle(event.target.value)} />
                  </label>
                  <label>Tags
                    <input value={noteTags} onChange={event => setNoteTags(event.target.value)}
                      placeholder="Separate tags with commas" />
                  </label>
                  <button className="primary-button" type="submit">Save details</button>
                </form>
                <dl className="note-metadata">
                  <div><dt>Created</dt><dd>{formatDate(activeNote.createdAt)}</dd></div>
                  <div><dt>Updated</dt><dd>{formatDate(activeNote.updatedAt)}</dd></div>
                  <div><dt>Canvas</dt><dd>{activeNote.document.mode === "a4" ? "A4 page" : "Infinite"}</dd></div>
                </dl>
                <p className="inspector-notice">Open a note canvas from its note card to edit drawing content.</p>
              </>
            : <>
                <p className="eyebrow">NOTE DETAILS</p>
                <h2>Inspector</h2>
                <p className="muted">Select a note to view and edit its library details.</p>
              </>}
        </aside>}
      </div>

      {folderDialog && (
        <div className="dialog-backdrop">
          <section className="library-dialog" role="dialog" aria-modal="true" aria-labelledby="folder-dialog-title">
            <h2 id="folder-dialog-title">
              {folderDialog.kind === "create" ? "Create folder"
                : folderDialog.kind === "rename" ? "Rename folder" : "Move folder"}
            </h2>
            <form onSubmit={handleFolderDialogSubmit}>
              {folderDialog.kind === "move"
                ? <label>New parent folder
                    <select value={folderDestination} onChange={event => setFolderDestination(event.target.value)}>
                      <option value="">No parent (top level)</option>
                      {destinationOptions.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
                    </select>
                  </label>
                : <label>Folder name
                    <input autoFocus value={folderName} maxLength={60} required
                      onChange={event => setFolderName(event.target.value)} />
                  </label>}
              <div className="dialog-actions">
                <button type="button" className="secondary-button" onClick={() => setFolderDialog(null)}>Cancel</button>
                <button type="submit" className="primary-button">
                  {folderDialog.kind === "move" ? "Move folder" : "Save"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
