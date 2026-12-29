import { libraryDb } from "./library-db";

// A session belongs to a tab. A restored tab may reclaim its ID during the
// grace period, but an opener/duplicate tab may also copy sessionStorage.
const ID_KEY = "scribble-session-id";
const PREFIX = "scribble-session:";
const GRACE = 5 * 60 * 1000;
let activeId: string | undefined;
let release: (() => void) | undefined;

export function getActiveSessionId() { return activeId; }

export function isVisible(record: { sessionId?: string }) {
  return !record.sessionId || record.sessionId === activeId;
}

function lastSeen(id: string) {
  return Number(localStorage.getItem(PREFIX + id));
}

// A positive timestamp is a heartbeat (in case of a crash). A negative one
// records pagehide. An open tab holds a Web Lock even when timers are throttled.
function claim(id: string, now: number): Promise<boolean> {
  if (!navigator.locks) return Promise.resolve(lastSeen(id) <= 0);
  return new Promise((resolve, reject) => {
    void navigator.locks.request(PREFIX + id, { ifAvailable: true }, lock => {
      if (!lock || (lastSeen(id) && now - Math.abs(lastSeen(id)) >= GRACE)) {
        resolve(false);
        return;
      }
      return new Promise<void>(unlock => {
        release = unlock;
        resolve(true);
      });
    }).catch(reject);
  });
}

function importClosures() {
  const key = "scribble-session-closures";
  const raw = localStorage.getItem(key);
  if (!raw) return;
  let old: unknown;
  try { old = JSON.parse(raw); } catch { return; }
  if (!old || typeof old !== "object") return;
  for (const [id, stamp] of Object.entries(old)) {
    if (typeof stamp === "number" && stamp > 0 && !lastSeen(id)) {
      localStorage.setItem(PREFIX + id, String(-stamp));
    }
  }
  localStorage.removeItem(key);
}

export async function initializeSession(now = Date.now()) {
  if (activeId && sessionStorage.getItem(ID_KEY) === activeId && lastSeen(activeId)) return;
  importClosures();
  // Older versions only recorded pagehide. Give abandoned sessions without
  // any timestamp a full grace period when upgrading the library.
  const sessions = await libraryDb.notes.orderBy("sessionId").uniqueKeys();
  for (const id of sessions) {
    if (typeof id === "string" && id && !lastSeen(id)) {
      localStorage.setItem(PREFIX + id, String(-now));
    }
  }
  const previous = sessionStorage.getItem(ID_KEY);
  const stamp = previous && lastSeen(previous);
  let id = previous && stamp && now - Math.abs(stamp) < GRACE ? previous : crypto.randomUUID();
  if (!await claim(id, now)) {
    id = crypto.randomUUID();
    if (!await claim(id, now)) throw Error("Could not start an independent session.");
  }
  activeId = id;
  sessionStorage.setItem(ID_KEY, id);
  localStorage.setItem(PREFIX + id, String(now));
}

export function markSessionClosed(now = Date.now()) {
  if (!activeId) return;
  try {
    localStorage.setItem(PREFIX + activeId, String(-now));
  } finally {
    release?.();
    release = undefined;
    activeId = undefined;
  }
}

export function refreshSession(now: number) {
  if (!activeId) return false;
  const stamp = lastSeen(activeId);
  if (!release && stamp <= 0) return false;
  localStorage.setItem(PREFIX + activeId, String(now));
  return true;
}

export async function expireSessions(now: number, purge: (id: string) => Promise<void>) {
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(PREFIX)) continue;
    const id = key.slice(PREFIX.length);
    const expired = () => id && id !== activeId && now - Math.abs(lastSeen(id)) >= GRACE;
    if (!expired()) continue;
    const clean = async () => {
      if (!lastSeen(id) || !expired()) return;
      await purge(id);
      localStorage.removeItem(key);
    };
    if (navigator.locks) {
      await navigator.locks.request(key, { ifAvailable: true }, lock => lock ? clean() : undefined);
    } else await clean();
  }
}
