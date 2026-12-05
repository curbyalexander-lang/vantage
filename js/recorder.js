// Records one play-through of a scenario for a signed-in participant.
// Saved at classes/{code}/participants/{participantId}/sessions/{sessionId}.
// The headset is the only writer of a session while it plays, so the whole
// document is saved each time (debounced).
import { db } from "./firebase.js";
import { collection, doc, setDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

export function createRecorder({ participant, projectId, projectName }) {
  if (!participant) {
    // Instructor preview: same calls, nothing saved.
    const noop = () => {};
    return { preview: true, event: noop, decision: noop, updateDecision: noop, ending: noop, updateEnding: noop, hotspot: noop, flush: async () => {} };
  }

  const sessions = collection(db, "classes", participant.code, "participants", participant.id, "sessions");
  const ref = doc(sessions);
  const now = () => Date.now();
  const data = {
    projectId,
    projectName,
    participantName: participant.name,
    startedAt: now(),
    updatedAt: now(),
    completed: false,
    decisions: [],   // { nodeId, nodeTitle, prompt, choice, target, targetTitle, at, superseded, confidence, influence, reflection }
    endings: [],     // { nodeId, title, message, at, reflection }
    hotspots: [],    // poll and quiz answers: { nodeId, nodeTitle, hotspotId, type, question, answer, correct, at }
    events: [{ t: "start", at: now() }],
    later: { decisions: {}, overall: "" }   // filled in on the laptop reflection page
  };

  let timer = null;
  let lastError = null;
  const flush = async () => {
    clearTimeout(timer);
    data.updatedAt = now();
    try {
      await setDoc(ref, structuredClone(data));
      lastError = null;
    } catch (e) {
      lastError = e;
      console.warn("Couldn't save responses:", e);
    }
  };
  const save = () => { clearTimeout(timer); timer = setTimeout(flush, 300); };
  flush();
  window.addEventListener("pagehide", flush);

  return {
    preview: false,
    id: ref.id,
    get lastError() { return lastError; },

    event(t, extra = {}) {
      data.events.push({ t, at: now(), ...extra });
      save();
    },

    decision(entry) {
      // Choosing again at the same point (after "Go back") replaces the earlier choice there.
      for (const d of data.decisions) if (d.nodeId === entry.nodeId) d.superseded = true;
      data.decisions.push({ ...entry, at: now(), superseded: false, confidence: null, influence: null, reflection: "" });
      data.events.push({ t: "choice", at: now(), node: entry.nodeId, choice: entry.choice });
      save();
    },

    updateDecision(patch) {
      const last = data.decisions.at(-1);
      if (last) { Object.assign(last, patch); save(); }
    },

    ending(entry) {
      data.endings.push({ ...entry, at: now(), reflection: "" });
      data.completed = true;
      data.events.push({ t: "end", at: now(), node: entry.nodeId });
      save();
    },

    hotspot(entry) {
      data.hotspots.push({ ...entry, at: now() });
      save();
    },

    updateEnding(patch) {
      const last = data.endings.at(-1);
      if (last) { Object.assign(last, patch); save(); }
    },

    flush
  };
}
