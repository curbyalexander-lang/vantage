// Participant sign-in helpers (class code + name + 4-digit PIN).
// Headsets are often shared, so a sign-in expires after a few hours of inactivity.

const KEY = "case360.participant";
const MAX_IDLE_MS = 3 * 60 * 60 * 1000;   // 3 hours

// No 0/O or 1/I, so codes are easy to read aloud and type.
export const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 6;

export function normalizeCode(input) {
  return String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
}

// "Jane D." and "jane d" are the same person.
export function nameKey(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// The participant's ID is a hash of class code + name + PIN, so the PIN itself is never stored.
export async function participantId(code, key, pin) {
  const data = new TextEncoder().encode(`${code}|${key}|${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

export function getParticipant() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY));
    if (!p) return null;
    if (Date.now() - p.lastActive > MAX_IDLE_MS) {
      localStorage.removeItem(KEY);
      return null;
    }
    p.lastActive = Date.now();
    localStorage.setItem(KEY, JSON.stringify(p));
    return p;
  } catch {
    return null;
  }
}

export function saveParticipant({ code, className, id, name }) {
  const p = { code, className, id, name, lastActive: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode: sign-in lasts this page only */ }
  return p;
}

export function signOutParticipant() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
