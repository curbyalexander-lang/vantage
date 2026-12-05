import { db, isConfigured } from "./firebase.js";
import {
  doc, getDoc, getDocs, collection, query, where, writeBatch, updateDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {
  normalizeCode, nameKey, participantId, getParticipant, saveParticipant, signOutParticipant
} from "./participant.js";

const $ = (id) => document.getElementById(id);
let currentClass = null;   // { code, ...classDoc }

function showStep(step) {
  for (const id of ["code-step", "name-step", "home-step"]) $(id).hidden = id !== step;
  const first = $(step).querySelector("input");
  if (first && window.matchMedia("(min-width: 700px)").matches) first.focus();
}

function status(id, msg, kind = "") {
  $(id).textContent = msg;
  $(id).className = "status " + kind;
}

function setWho(p) {
  $("who").textContent = p ? `Signed in as ${p.name}` : "";
  $("sign-out-btn").hidden = !p;
}

async function loadClass(code) {
  const snap = await getDoc(doc(db, "classes", code));
  if (!snap.exists()) throw new Error("We couldn't find that class code. Check it and try again.");
  const data = snap.data();
  if (!data.active) throw new Error("This class is closed right now. Ask your instructor to open it.");
  return { code, ...data };
}

/* ---------- Start ---------- */

if (!isConfigured) {
  $("config-banner").hidden = false;
} else {
  start();
}

async function start() {
  const existing = getParticipant();
  if (existing) {
    try {
      currentClass = await loadClass(existing.code);
      setWho(existing);
      await showHome(existing);
      return;
    } catch {
      signOutParticipant();
    }
  }
  const fromLink = normalizeCode(new URLSearchParams(location.search).get("code"));
  if (fromLink) $("code-input").value = fromLink;
  showStep("code-step");
}

/* ---------- Step 1: class code ---------- */

$("code-input").addEventListener("input", (e) => {
  const v = normalizeCode(e.target.value);
  if (v !== e.target.value) e.target.value = v;
});

$("code-step").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = normalizeCode($("code-input").value);
  if (code.length < 4) { status("code-status", "Enter the code your instructor gave you.", "error"); return; }
  status("code-status", "Checking…");
  try {
    currentClass = await loadClass(code);
    status("code-status", "");
    $("class-label").textContent = `Class: ${currentClass.name} (${code})`;
    showStep("name-step");
  } catch (err) {
    status("code-status", err.message, "error");
  }
});

$("back-to-code").addEventListener("click", () => {
  status("name-status", "");
  showStep("code-step");
});

/* ---------- Step 2: name + PIN ---------- */

$("pin-input").addEventListener("input", (e) => {
  const v = e.target.value.replace(/\D/g, "").slice(0, 4);
  if (v !== e.target.value) e.target.value = v;
});

$("name-step").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("name-input").value.trim().replace(/\s+/g, " ");
  const key = nameKey(name);
  const pin = $("pin-input").value;
  if (!key) { status("name-status", "Enter your name.", "error"); return; }
  if (!/^\d{4}$/.test(pin)) { status("name-status", "Your PIN is 4 digits.", "error"); return; }

  const code = currentClass.code;
  status("name-status", "Signing in…");
  try {
    const id = await participantId(code, key, pin);
    const pRef = doc(db, "classes", code, "participants", id);
    const pSnap = await getDoc(pRef);

    let displayName = name;
    if (pSnap.exists()) {
      displayName = pSnap.data().name;
      updateDoc(pRef, { lastSeen: serverTimestamp() }).catch(() => {});
    } else {
      const nameRef = doc(db, "classes", code, "names", key);
      if ((await getDoc(nameRef)).exists()) {
        status("name-status", "That name is already signed up in this class with a different PIN. Check your PIN. If this is your first time, add your last initial to your name.", "error");
        return;
      }
      const batch = writeBatch(db);
      batch.set(nameRef, { name, createdAt: serverTimestamp() });
      batch.set(pRef, { name, nameKey: key, createdAt: serverTimestamp(), lastSeen: serverTimestamp() });
      await batch.commit();
    }

    const p = saveParticipant({ code, className: currentClass.name, id, name: displayName });
    $("pin-input").value = "";
    status("name-status", "");
    setWho(p);
    await showHome(p);
  } catch (err) {
    status("name-status", "Couldn't sign in: " + err.message, "error");
  }
});

/* ---------- Step 3: scenarios ---------- */

async function showHome(p) {
  showStep("home-step");
  $("home-class").textContent = `Class: ${currentClass.name} (${currentClass.code})`;
  $("home-greeting").textContent = `Hi, ${p.name.split(" ")[0]}`;
  const list = $("scenario-list");
  list.replaceChildren();
  const msg = $("home-message");
  msg.hidden = false;
  msg.textContent = "Loading scenarios…";

  loadSessions(p);   // runs alongside the scenario list
  const ids = currentClass.projectIds || [];
  const projects = (await Promise.all(ids.map(async (id) => {
    try {
      const snap = await getDoc(doc(db, "projects", id));
      return snap.exists() ? { id, ...snap.data() } : null;
    } catch { return null; }
  }))).filter((proj) => proj && proj.scenario?.start);

  if (!projects.length) {
    msg.textContent = "No scenarios are ready for this class yet. Check back later.";
    return;
  }
  msg.hidden = true;

  for (const proj of projects) {
    const li = document.createElement("li");
    li.className = "card";
    const href = `viewer.html?project=${encodeURIComponent(proj.id)}&from=join`;

    const thumb = document.createElement("a");
    thumb.href = href;
    thumb.className = "thumb";
    thumb.textContent = "360° scenario";
    li.append(thumb);
    coverImage(proj.id, proj.scenario.start).then((url) => {
      if (!url) return;
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      thumb.replaceChildren(img);
    });

    const body = document.createElement("div");
    body.className = "card-body";
    const h3 = document.createElement("h3");
    h3.textContent = proj.name;
    body.append(h3);
    if (proj.description) {
      const d = document.createElement("p");
      d.className = "small clamp";
      d.textContent = proj.description;
      body.append(d);
    }
    const actions = document.createElement("div");
    actions.className = "card-actions";
    const go = document.createElement("a");
    go.href = href;
    go.className = "btn btn-primary btn-big";
    go.textContent = "Start";
    actions.append(go);
    body.append(actions);
    li.append(body);
    list.append(li);
  }
}

async function loadSessions(p) {
  const panel = $("sessions-panel");
  const list = $("session-list");
  list.replaceChildren();
  panel.hidden = true;
  try {
    const snap = await getDocs(collection(db, "classes", p.code, "participants", p.id, "sessions"));
    const sessions = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .filter((s) => (s.decisions || []).length || (s.endings || []).length)
      .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    if (!sessions.length) return;
    for (const s of sessions) {
      const li = document.createElement("li");
      const info = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = s.projectName;
      const meta = document.createElement("div");
      meta.className = "muted small";
      const n = (s.decisions || []).filter((d) => !d.superseded).length;
      const wrote = Object.values(s.later?.decisions || {}).some((t) => t && t.trim()) || (s.later?.overall || "").trim();
      meta.textContent = [
        new Date(s.startedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
        s.completed ? "Completed" : "Not finished",
        `${n} decision${n === 1 ? "" : "s"}`,
        wrote ? "Reflection started" : "No reflection yet"
      ].join(" · ");
      info.append(title, meta);
      const a = document.createElement("a");
      a.className = "btn " + (wrote ? "btn-ghost" : "btn-primary");
      a.href = `reflect.html?session=${encodeURIComponent(s.id)}`;
      a.textContent = wrote ? "Edit reflection" : "Write reflection";
      li.append(info, a);
      list.append(li);
    }
    panel.hidden = false;
  } catch {
    // Not critical; the scenario list still works.
  }
}

async function coverImage(projectId, startId) {
  try {
    const snap = await getDocs(query(collection(db, "media"), where("projectId", "==", projectId)));
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return (items.find((m) => m.id === startId) || items.find((m) => m.thumbUrl))?.thumbUrl || null;
  } catch {
    return null;
  }
}

/* ---------- Sign out ---------- */

$("sign-out-btn").addEventListener("click", () => {
  signOutParticipant();
  setWho(null);
  $("name-input").value = "";
  $("pin-input").value = "";
  $("code-input").value = currentClass?.code || "";
  showStep("code-step");
});
