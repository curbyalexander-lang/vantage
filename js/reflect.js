// Laptop reflection: the student's path through a scenario, with room to write at length.
import { db, isConfigured } from "./firebase.js";
import { doc, getDoc, updateDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { getParticipant } from "./participant.js";
import { normalizeReflection } from "./reflection-config.js";

const $ = (id) => document.getElementById(id);
const sessionId = new URLSearchParams(location.search).get("session");
const participant = getParticipant();
let ref = null;
let later = { decisions: {}, overall: "" };
let dirty = false;
let timer = null;

function message(text, linkText, href) {
  const el = $("reflect-message");
  el.textContent = text + " ";
  if (linkText) {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = linkText;
    el.append(a);
  }
  el.hidden = false;
}

const when = (ms) => (ms ? new Date(ms).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

start();

async function start() {
  if (!isConfigured) return message("Firebase isn't connected yet.");
  if (!participant) return message("Please sign in first.", "Go to sign-in", "join.html");
  if (!sessionId) return message("No session selected.", "Back to my scenarios", "join.html");
  $("who").textContent = `Signed in as ${participant.name}`;

  ref = doc(db, "classes", participant.code, "participants", participant.id, "sessions", sessionId);
  let session;
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return message("That session wasn't found.", "Back to my scenarios", "join.html");
    session = snap.data();
  } catch (e) {
    return message("Couldn't load your session: " + e.message);
  }

  let ask = normalizeReflection(null);
  try {
    const p = await getDoc(doc(db, "projects", session.projectId));
    if (p.exists()) ask = normalizeReflection(p.data().scenario?.reflection);
  } catch { /* use defaults */ }

  later = { decisions: { ...(session.later?.decisions || {}) }, overall: session.later?.overall || "" };
  document.title = `${session.projectName} · Reflection`;
  $("session-title").textContent = session.projectName;
  $("session-meta").textContent = `${when(session.startedAt)} · ${session.completed ? "Completed" : "Not finished"}`;
  renderSteps(session, ask);
  $("overall-prompt").textContent = ask.laptop.overallPrompt;
  $("overall-input").value = later.overall;
  $("overall-input").addEventListener("input", (e) => { later.overall = e.target.value; changed(); });
  $("reflect-content").hidden = false;
}

function renderSteps(session, ask) {
  const steps = $("steps");
  steps.replaceChildren();
  const decisions = session.decisions || [];
  const endings = session.endings || [];

  if (!decisions.length && !endings.length) {
    const p = document.createElement("p");
    p.className = "panel muted";
    p.textContent = "This session has no decisions yet.";
    steps.append(p);
    return;
  }

  // Interleave decisions and endings in the order they happened.
  const timeline = [
    ...decisions.map((d, i) => ({ kind: "decision", at: d.at, d, i })),
    ...endings.map((e) => ({ kind: "ending", at: e.at, e }))
  ].sort((a, b) => a.at - b.at);

  let n = 0;
  for (const step of timeline) {
    const card = document.createElement("div");
    card.className = "panel step";

    if (step.kind === "decision") {
      const d = step.d;
      n += 1;
      if (d.superseded) card.classList.add("superseded");
      const label = document.createElement("p");
      label.className = "muted small";
      label.textContent = `Decision ${n} · ${d.nodeTitle}${d.superseded ? " · You went back and chose again" : ""}`;
      const h3 = document.createElement("h3");
      h3.textContent = d.prompt || "What do you do?";
      card.append(label, h3);

      const facts = document.createElement("dl");
      facts.className = "facts";
      addFact(facts, "You chose", `${d.choice}${d.targetTitle ? `  →  ${d.targetTitle}` : ""}`);
      if (d.confidence != null) addFact(facts, "Confidence", `${d.confidence} of 5`);
      if (d.influence) addFact(facts, "Influenced most by", d.influence);
      if (d.reflection) addFact(facts, "In the headset you wrote", `“${d.reflection}”`);
      card.append(facts);

      const lab = document.createElement("label");
      lab.className = "field";
      lab.textContent = ask.laptop.decisionPrompt;
      const ta = document.createElement("textarea");
      ta.className = "reflect-text";
      ta.rows = 5;
      ta.maxLength = 10000;
      ta.value = later.decisions[String(step.i)] || "";
      ta.addEventListener("input", () => { later.decisions[String(step.i)] = ta.value; changed(); });
      lab.append(ta);
      card.append(lab);
    } else {
      const e = step.e;
      card.classList.add("ending");
      const label = document.createElement("p");
      label.className = "muted small";
      label.textContent = `Ending · ${e.title}`;
      const p = document.createElement("p");
      p.textContent = e.message;
      card.append(label, p);
      if (e.reflection) {
        const facts = document.createElement("dl");
        facts.className = "facts";
        addFact(facts, "In the headset you wrote", `“${e.reflection}”`);
        card.append(facts);
      }
    }
    steps.append(card);
  }
}

function addFact(dl, term, value) {
  const dt = document.createElement("dt");
  dt.textContent = term;
  const dd = document.createElement("dd");
  dd.textContent = value;
  dl.append(dt, dd);
}

/* ---------- Saving ---------- */

function changed() {
  dirty = true;
  $("save-status").textContent = "Unsaved changes…";
  clearTimeout(timer);
  timer = setTimeout(save, 1500);
}

async function save() {
  clearTimeout(timer);
  if (!ref || !dirty) return;
  dirty = false;
  $("save-status").textContent = "Saving…";
  try {
    await updateDoc(ref, { later: structuredClone(later), updatedAt: Date.now() });
    $("save-status").textContent = `Saved at ${new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  } catch (e) {
    dirty = true;
    $("save-status").textContent = "Couldn't save: " + e.message;
  }
}

$("save-btn").addEventListener("click", save);
window.addEventListener("beforeunload", (e) => {
  if (dirty) { save(); e.preventDefault(); e.returnValue = ""; }
});
