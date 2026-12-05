import { auth, db, storage, isConfigured, fmtBytes, fmtTime, describeFormat } from "./firebase.js";
import { ADMIN_EMAILS } from "./firebase-config.js";
import {
  GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  collection, doc, addDoc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, onSnapshot, query, orderBy,
  serverTimestamp, arrayUnion, arrayRemove
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {
  ref, uploadBytesResumable, getDownloadURL, deleteObject
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js";
import { randomCode } from "./participant.js";

const $ = (id) => document.getElementById(id);
const UNASSIGNED = "unassigned";   // pseudo-project for media uploaded before projects existed

let currentUser = null;
let projects = [];
let media = [];
let projectsLoaded = false;
let mediaLoaded = false;
let currentProjectId = null;   // from the URL hash
let selected = null;           // file chosen for upload
let activeTask = null;         // current resumable upload, for Cancel
let draft = null;              // scenario being edited
let draftDirty = false;
let editorKey = "";            // what the scenario editor was last built from
let editorItems = [];
let showClasses = false;       // #/classes
let classes = [];
let classesLoaded = false;
let classesUnsub = null;
const classDetails = new Map(); // code -> { participants: [] | null, loading: bool }

const isAdmin = (user = currentUser) =>
  !!user && ADMIN_EMAILS.map((e) => e.toLowerCase()).includes((user.email || "").toLowerCase());

const mediaIn = (projectId) =>
  projectId === UNASSIGNED
    ? media.filter((m) => !m.projectId || !projects.some((p) => p.id === m.projectId))
    : media.filter((m) => m.projectId === projectId);

/* ============ Auth ============ */

if (!isConfigured) {
  $("config-banner").hidden = false;
  $("sign-in-btn").disabled = true;
}

$("sign-in-btn").addEventListener("click", async () => {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    if (e.code !== "auth/popup-closed-by-user") alert("Sign-in failed: " + e.message);
  }
});
$("sign-out-btn").addEventListener("click", () => signOut(auth));

if (isConfigured) {
  onAuthStateChanged(auth, (user) => {
    currentUser = user;
    $("sign-in-btn").hidden = !!user;
    $("sign-out-btn").hidden = !user;
    $("user-label").textContent = user ? user.email + (isAdmin(user) ? "" : " (view only)") : "";
    watchClasses();
    render();
  });
}

/* ============ Data ============ */

if (isConfigured) {
  onSnapshot(query(collection(db, "projects"), orderBy("createdAt", "desc")), (snap) => {
    projects = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    projectsLoaded = true;
    render();
  }, (err) => showMessage("projects-message", "Couldn't load projects: " + err.message));

  // All media in one listener; filtered by project in the page. Fine at classroom scale.
  onSnapshot(query(collection(db, "media"), orderBy("createdAt", "desc")), (snap) => {
    media = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    mediaLoaded = true;
    render();
  }, (err) => showMessage("media-message", "Couldn't load media: " + err.message));
} else {
  showMessage("projects-message", "Connect Firebase to see your projects.");
}

/* ============ Routing ============ */

function route() {
  showClasses = location.hash === "#/classes";
  const m = location.hash.match(/^#\/project\/(.+)$/);
  const next = m ? decodeURIComponent(m[1]) : null;
  if (next !== currentProjectId) {
    if (draftDirty && !confirm("You have unsaved scenario changes. Leave without saving?")) {
      location.hash = `#/project/${encodeURIComponent(currentProjectId)}`;
      return;
    }
    draftDirty = false;
    draft = null;
    editorKey = "";
    currentProjectId = next;
    $("edit-project-form").hidden = true;
    if (!activeTask) resetUploadForm();
    window.scrollTo(0, 0);
  }
  render();
}
window.addEventListener("hashchange", route);
// (first route() call is at the end of this file, after everything is defined)

/* ============ Rendering ============ */

function render() {
  const project = currentProjectId === UNASSIGNED
    ? { id: UNASSIGNED, name: "Unassigned media", description: "Uploaded before projects existed. Use “Move to” on each item to file it in a project." }
    : projects.find((p) => p.id === currentProjectId);

  $("admin-nav").hidden = !isAdmin();
  $("nav-classes").classList.toggle("active", showClasses);
  $("nav-projects").classList.toggle("active", !showClasses);
  $("classes-view").hidden = !showClasses;
  if (showClasses) {
    for (const id of ["projects-view", "project-view", "missing-view"]) $(id).hidden = true;
    document.title = "Classes · 360 Case Studies";
    renderClasses();
    return;
  }

  const missing = currentProjectId && !project && projectsLoaded;
  $("projects-view").hidden = !!currentProjectId;
  $("project-view").hidden = !project;
  $("missing-view").hidden = !missing;
  if (!currentProjectId) document.title = "360 Case Studies";

  if (!currentProjectId) renderProjectList();
  else if (project) renderProject(project);
}

function renderProjectList() {
  $("new-project-btn").hidden = !isAdmin();
  if (!isAdmin()) $("new-project-form").hidden = true;

  const list = $("project-list");
  list.replaceChildren();
  if (!isConfigured) return;
  if (!projectsLoaded) { showMessage("projects-message", "Loading…"); return; }

  const cards = [...projects];
  if (mediaLoaded && mediaIn(UNASSIGNED).length) {
    cards.push({ id: UNASSIGNED, name: "Unassigned media", description: "Media uploaded before projects existed." });
  }
  showMessage("projects-message", cards.length ? "" :
    (isAdmin() ? "No projects yet. Create one to start uploading." : "No projects yet."));

  for (const p of cards) {
    const items = mediaIn(p.id);
    const li = document.createElement("li");
    li.className = "card";

    const href = `#/project/${encodeURIComponent(p.id)}`;
    const thumb = document.createElement("a");
    thumb.href = href;
    thumb.className = "thumb";
    const cover = items.find((m) => m.thumbUrl);
    if (cover) {
      const img = document.createElement("img");
      img.src = cover.thumbUrl;
      img.alt = "";
      img.loading = "lazy";
      thumb.append(img);
    } else {
      thumb.textContent = "No media yet";
    }

    const body = document.createElement("div");
    body.className = "card-body";
    const h3 = document.createElement("h3");
    const link = document.createElement("a");
    link.href = href;
    link.textContent = p.name;
    h3.append(link);
    const count = document.createElement("p");
    count.className = "muted small";
    count.textContent = countLabel(items);
    body.append(h3, count);
    if (p.description) {
      const d = document.createElement("p");
      d.className = "small clamp";
      d.textContent = p.description;
      body.append(d);
    }

    li.append(thumb, body);
    list.append(li);
  }
}

function renderProject(project) {
  const real = project.id !== UNASSIGNED;
  const admin = isAdmin();
  $("project-name").textContent = project.name;
  $("project-desc").textContent = project.description || "";
  $("project-desc").hidden = !project.description;
  $("project-admin").hidden = !(admin && real);
  $("upload-panel").hidden = !(admin && real);
  document.title = `${project.name} · 360 Case Studies`;

  const items = mediaIn(project.id);
  $("media-count").textContent = countLabel(items);
  showMessage("media-message", !mediaLoaded ? "Loading…" : items.length ? "" :
    (admin && real ? "No media yet. Upload a 360° photo or video above." : "No media in this project yet."));

  const list = $("media-list");
  list.replaceChildren();
  for (const item of items) list.append(mediaCard(item, admin));

  const playable = real && project.scenario?.start && items.some((m) => m.id === project.scenario.start);
  $("play-scenario-link").hidden = !playable;
  $("play-scenario-link").href = `viewer.html?project=${encodeURIComponent(project.id)}`;

  renderScenarioEditor(project, items);
}

/* ============ Scenario editor ============ */
// Saved on the project document as:
// scenario: { start: mediaId, nodes: { [mediaId]: { type: "decision"|"end", prompt, choices: [{label, target}], endMessage } } }

const MAX_CHOICES = 4;

window.addEventListener("beforeunload", (e) => {
  if (draftDirty) { e.preventDefault(); e.returnValue = ""; }
});

function normalizeScenario(source, items) {
  const ids = new Set(items.map((i) => i.id));
  const s = source ? structuredClone(source) : {};
  const out = { start: ids.has(s.start) ? s.start : null, nodes: {} };
  for (const item of items) {
    const n = s.nodes?.[item.id] || {};
    out.nodes[item.id] = {
      type: n.type === "decision" ? "decision" : "end",
      prompt: n.prompt || "",
      choices: Array.isArray(n.choices) ? n.choices.map((c) => ({ label: c.label || "", target: c.target || "" })) : [],
      endMessage: n.endMessage || ""
    };
  }
  return out;
}

function renderScenarioEditor(project, items) {
  const show = isAdmin() && project.id !== UNASSIGNED && items.length > 0;
  $("scenario-panel").hidden = !show;
  if (!show) return;

  // Oldest first reads like a storyboard.
  const ordered = [...items].reverse();
  const key = project.id + "|" + ordered.map((i) => `${i.id}:${i.title}`).join(",") + "|" + JSON.stringify(project.scenario || null);
  if (key === editorKey) return;           // nothing changed underneath us
  editorKey = key;
  editorItems = ordered;
  draft = normalizeScenario(draftDirty ? draft : project.scenario, ordered);
  buildEditor();
}

function buildEditor() {
  const items = editorItems;
  const start = $("start-select");
  start.replaceChildren(new Option("— Choose the first clip —", ""));
  for (const i of items) start.append(new Option(i.title, i.id));
  start.value = draft.start || "";
  start.onchange = () => {
    draft.start = start.value || null;
    markDirty();
    buildEditor();
  };

  const list = $("node-list");
  list.replaceChildren();
  const startItem = items.find((i) => i.id === draft.start);
  const rest = items.filter((i) => i.id !== draft.start);
  for (const item of startItem ? [startItem, ...rest] : rest) list.append(buildNode(item));
  updateWarnings();
}

function buildNode(item) {
  const node = draft.nodes[item.id];
  const el = document.createElement("div");
  el.className = "node" + (item.id === draft.start ? " node-start" : "");
  el.dataset.id = item.id;

  // Header
  const head = document.createElement("div");
  head.className = "node-head";
  const thumb = document.createElement(item.thumbUrl ? "img" : "div");
  thumb.className = "node-thumb";
  if (item.thumbUrl) { thumb.src = item.thumbUrl; thumb.alt = ""; }
  const titleWrap = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = item.title;
  const meta = document.createElement("div");
  meta.className = "muted small";
  meta.textContent = item.kind === "video" ? `Video${item.duration ? " · " + fmtTime(item.duration) : ""}` : "Photo";
  titleWrap.append(title, meta);
  head.append(thumb, titleWrap);
  if (item.id === draft.start) {
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = "Start";
    head.append(badge);
  }
  el.append(head);

  // Decision or end
  const typeRow = document.createElement("div");
  typeRow.className = "node-type";
  const lead = document.createElement("span");
  lead.className = "small muted";
  lead.textContent = item.kind === "video" ? "When this clip ends:" : "On this photo:";
  typeRow.append(lead);
  for (const [value, text] of [["decision", "Show a decision"], ["end", "End the scenario"]]) {
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = `type-${item.id}`;
    radio.value = value;
    radio.checked = node.type === value;
    radio.addEventListener("change", () => {
      node.type = value;
      if (value === "decision" && !node.choices.length) node.choices.push({ label: "", target: "" }, { label: "", target: "" });
      markDirty();
      el.replaceWith(buildNode(item));
      updateWarnings();
    });
    label.append(radio, " " + text);
    typeRow.append(label);
  }
  el.append(typeRow);

  if (node.type === "decision") {
    const prompt = textField("Question", node.prompt, "e.g. The parent says the goals aren't ambitious enough. What do you do?", (v) => { node.prompt = v; });
    el.append(prompt);

    const choicesWrap = document.createElement("div");
    choicesWrap.className = "choices";
    node.choices.forEach((choice, idx) => {
      const row = document.createElement("div");
      row.className = "choice-row";

      const label = document.createElement("input");
      label.type = "text";
      label.maxLength = 120;
      label.placeholder = `Choice ${idx + 1}`;
      label.value = choice.label;
      label.addEventListener("input", () => { choice.label = label.value; markDirty(); updateWarnings(); });

      const arrow = document.createElement("span");
      arrow.className = "muted";
      arrow.textContent = "→";

      const target = document.createElement("select");
      target.append(new Option("— Go to clip —", ""));
      for (const i of editorItems) target.append(new Option(i.id === item.id ? `${i.title} (this clip again)` : i.title, i.id));
      if (choice.target && !editorItems.some((i) => i.id === choice.target)) {
        target.append(new Option("(deleted clip)", choice.target));
      }
      target.value = choice.target;
      target.addEventListener("change", () => { choice.target = target.value; markDirty(); updateWarnings(); });

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-ghost btn-icon";
      remove.title = "Remove choice";
      remove.setAttribute("aria-label", "Remove choice");
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        node.choices.splice(idx, 1);
        markDirty();
        el.replaceWith(buildNode(item));
        updateWarnings();
      });

      row.append(label, arrow, target, remove);
      choicesWrap.append(row);
    });
    el.append(choicesWrap);

    if (node.choices.length < MAX_CHOICES) {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "btn btn-ghost";
      add.textContent = "+ Add choice";
      add.addEventListener("click", () => {
        node.choices.push({ label: "", target: "" });
        markDirty();
        const fresh = buildNode(item);
        el.replaceWith(fresh);
        fresh.querySelectorAll(".choice-row input")[node.choices.length - 1]?.focus();
        updateWarnings();
      });
      el.append(add);
    }
  } else {
    el.append(textField("Closing message (optional)", node.endMessage, "e.g. This is one way the meeting can end. Reflect on what led here.", (v) => { node.endMessage = v; }));
  }
  return el;
}

function textField(labelText, value, placeholder, onInput) {
  const label = document.createElement("label");
  label.className = "field";
  label.textContent = labelText;
  const input = document.createElement("textarea");
  input.rows = 2;
  input.maxLength = 500;
  input.placeholder = placeholder;
  input.value = value;
  input.addEventListener("input", () => { onInput(input.value); markDirty(); });
  label.append(input);
  return label;
}

function scenarioWarnings() {
  const items = editorItems;
  const byId = new Map(items.map((i) => [i.id, i]));
  const warnings = [];
  if (!draft.start) warnings.push("Choose the clip the scenario starts with.");

  for (const item of items) {
    const n = draft.nodes[item.id];
    if (n.type !== "decision") continue;
    if (!n.choices.length) warnings.push(`"${item.title}" shows a decision but has no choices.`);
    n.choices.forEach((c, i) => {
      if (!c.label.trim()) warnings.push(`"${item.title}": choice ${i + 1} needs text.`);
      if (!byId.has(c.target)) warnings.push(`"${item.title}": choice ${i + 1} needs a clip to go to.`);
    });
  }

  if (draft.start) {
    const seen = new Set([draft.start]);
    const queue = [draft.start];
    while (queue.length) {
      const n = draft.nodes[queue.shift()];
      if (n?.type !== "decision") continue;
      for (const c of n.choices) {
        if (byId.has(c.target) && c.label.trim() && !seen.has(c.target)) { seen.add(c.target); queue.push(c.target); }
      }
    }
    const unreachable = items.filter((i) => !seen.has(i.id)).map((i) => `"${i.title}"`);
    if (unreachable.length) warnings.push(`Not reachable from the start yet: ${unreachable.join(", ")}.`);
  }
  return warnings;
}

function updateWarnings() {
  const list = $("scenario-warnings");
  list.replaceChildren();
  const warnings = scenarioWarnings();
  if (!warnings.length) {
    const li = document.createElement("li");
    li.className = "ok";
    li.textContent = "Every clip is connected and every choice has a destination.";
    list.append(li);
    return;
  }
  for (const w of warnings) {
    const li = document.createElement("li");
    li.textContent = w;
    list.append(li);
  }
}

function markDirty() {
  draftDirty = true;
  $("save-scenario-btn").disabled = false;
  const s = $("scenario-status");
  s.textContent = "Unsaved changes. Play scenario uses the last saved version.";
  s.className = "status warn";
}

$("save-scenario-btn").addEventListener("click", async () => {
  if (!isAdmin() || !draft || !currentProjectId || currentProjectId === UNASSIGNED) return;
  const btn = $("save-scenario-btn");
  const s = $("scenario-status");
  btn.disabled = true;
  s.textContent = "Saving…";
  s.className = "status";
  try {
    const clean = structuredClone(draft);
    for (const n of Object.values(clean.nodes)) {
      n.prompt = n.prompt.trim();
      n.endMessage = n.endMessage.trim();
      n.choices = n.choices.map((c) => ({ label: c.label.trim(), target: c.target }));
    }
    draftDirty = false;
    await updateDoc(doc(db, "projects", currentProjectId), { scenario: clean, updatedAt: serverTimestamp() });
    const warnings = scenarioWarnings().length;
    s.textContent = warnings ? `Saved. ${warnings} item${warnings === 1 ? "" : "s"} above still need attention.` : "Saved.";
    s.className = "status ok";
  } catch (err) {
    draftDirty = true;
    btn.disabled = false;
    s.textContent = "Couldn't save: " + err.message;
    s.className = "status error";
  }
});

function mediaCard(item, admin) {
  const li = document.createElement("li");
  li.className = "card";

  const viewUrl = `viewer.html?id=${encodeURIComponent(item.id)}`;
  const thumb = document.createElement("a");
  thumb.href = viewUrl;
  thumb.className = "thumb";
  if (item.thumbUrl) {
    const img = document.createElement("img");
    img.src = item.thumbUrl;
    img.alt = "";
    img.loading = "lazy";
    thumb.append(img);
  } else {
    thumb.textContent = item.kind === "video" ? "360° video" : "360° photo";
  }

  const body = document.createElement("div");
  body.className = "card-body";
  const h3 = document.createElement("h3");
  h3.textContent = item.title;
  const meta = document.createElement("p");
  meta.className = "muted small";
  const parts = [item.kind === "video" ? "Video" : "Photo", describeFormat(item)];
  if (item.width) parts.push(`${item.width}×${item.height}`);
  if (item.duration) parts.push(fmtTime(item.duration));
  parts.push(fmtBytes(item.size));
  meta.textContent = parts.join(" · ");
  body.append(h3, meta);
  if (item.notes) {
    const notes = document.createElement("p");
    notes.className = "small";
    notes.textContent = item.notes;
    body.append(notes);
  }

  const actions = document.createElement("div");
  actions.className = "card-actions";

  const view = document.createElement("a");
  view.href = viewUrl;
  view.className = "btn btn-primary";
  view.textContent = "View";

  const copy = document.createElement("button");
  copy.className = "btn btn-ghost";
  copy.textContent = "Copy link";
  copy.addEventListener("click", async () => {
    const link = new URL(viewUrl, location.href).href;
    try { await navigator.clipboard.writeText(link); copy.textContent = "Copied"; }
    catch { prompt("Copy this link:", link); }
    setTimeout(() => { copy.textContent = "Copy link"; }, 1500);
  });
  actions.append(view, copy);

  if (admin) {
    const del = document.createElement("button");
    del.className = "btn btn-danger";
    del.textContent = "Delete";
    del.addEventListener("click", async () => {
      if (!confirm(`Delete "${item.title}"? This removes the file and can't be undone.`)) return;
      del.disabled = true;
      try { await deleteMedia(item); }
      catch (e) { alert("Delete failed: " + e.message); del.disabled = false; }
    });
    actions.append(del);
  }
  body.append(actions);

  if (admin && projects.length) {
    const move = document.createElement("label");
    move.className = "move small muted";
    move.textContent = "Move to ";
    const select = document.createElement("select");
    const current = item.projectId && projects.some((p) => p.id === item.projectId) ? item.projectId : "";
    select.append(new Option("Unassigned", ""));
    for (const p of projects) select.append(new Option(p.name, p.id));
    select.value = current;
    select.addEventListener("change", async () => {
      select.disabled = true;
      try { await updateDoc(doc(db, "media", item.id), { projectId: select.value || null }); }
      catch (e) { alert("Move failed: " + e.message); select.value = current; select.disabled = false; }
    });
    move.append(select);
    body.append(move);
  }

  li.append(thumb, body);
  return li;
}

function countLabel(items) {
  const photos = items.filter((m) => m.kind !== "video").length;
  const videos = items.length - photos;
  if (!items.length) return "Empty";
  const parts = [];
  if (photos) parts.push(`${photos} photo${photos === 1 ? "" : "s"}`);
  if (videos) parts.push(`${videos} video${videos === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

function showMessage(id, msg) {
  const el = $(id);
  el.textContent = msg;
  el.hidden = !msg;
}

/* ============ Create / edit / delete projects ============ */

$("new-project-btn").addEventListener("click", () => {
  $("new-project-form").hidden = false;
  $("new-project-name").focus();
});
$("new-project-cancel").addEventListener("click", () => {
  $("new-project-form").reset();
  $("new-project-form").hidden = true;
});

$("new-project-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin()) return;
  const name = $("new-project-name").value.trim();
  if (!name) { $("new-project-name").focus(); return; }
  const status = $("new-project-status");
  status.textContent = "Creating…";
  status.className = "status";
  try {
    const created = await addDoc(collection(db, "projects"), {
      name,
      description: $("new-project-desc").value.trim(),
      createdBy: currentUser.email,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    $("new-project-form").reset();
    $("new-project-form").hidden = true;
    status.textContent = "";
    location.hash = `#/project/${encodeURIComponent(created.id)}`;
  } catch (err) {
    status.textContent = "Couldn't create the project: " + err.message;
    status.className = "status error";
  }
});

$("edit-project-btn").addEventListener("click", () => {
  const p = projects.find((x) => x.id === currentProjectId);
  if (!p) return;
  $("edit-project-name").value = p.name;
  $("edit-project-desc").value = p.description || "";
  $("edit-project-form").hidden = false;
  $("edit-project-name").focus();
});
$("edit-project-cancel").addEventListener("click", () => { $("edit-project-form").hidden = true; });

$("edit-project-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("edit-project-name").value.trim();
  if (!name || !isAdmin()) return;
  try {
    await updateDoc(doc(db, "projects", currentProjectId), {
      name,
      description: $("edit-project-desc").value.trim(),
      updatedAt: serverTimestamp()
    });
    $("edit-project-form").hidden = true;
  } catch (err) {
    alert("Couldn't save: " + err.message);
  }
});

$("delete-project-btn").addEventListener("click", async () => {
  const p = projects.find((x) => x.id === currentProjectId);
  if (!p || !isAdmin()) return;
  const items = mediaIn(p.id);
  const msg = items.length
    ? `Delete "${p.name}" and its ${items.length} media file${items.length === 1 ? "" : "s"}? This can't be undone.`
    : `Delete "${p.name}"?`;
  if (!confirm(msg)) return;

  const btn = $("delete-project-btn");
  btn.disabled = true;
  try {
    for (const item of items) await deleteMedia(item);
    await deleteDoc(doc(db, "projects", p.id));
    location.hash = "";
  } catch (err) {
    alert("Delete stopped partway: " + err.message);
  } finally {
    btn.disabled = false;
  }
});

async function deleteMedia(item) {
  const ignoreMissing = (e) => { if (e.code !== "storage/object-not-found") throw e; };
  await deleteObject(ref(storage, item.storagePath)).catch(ignoreMissing);
  if (item.thumbPath) await deleteObject(ref(storage, item.thumbPath)).catch(ignoreMissing);
  await deleteDoc(doc(db, "media", item.id));
}

/* ============ File selection ============ */

const fileInput = $("file-input");
const dropzone = $("dropzone");

fileInput.addEventListener("change", () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});
["dragenter", "dragover"].forEach((t) =>
  dropzone.addEventListener(t, (e) => { e.preventDefault(); dropzone.classList.add("over"); }));
["dragleave", "drop"].forEach((t) =>
  dropzone.addEventListener(t, () => dropzone.classList.remove("over")));
dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f && !activeTask) handleFile(f);
});

$("projection-select").addEventListener("change", updateDetails);
$("stereo-select").addEventListener("change", updateDetails);

async function handleFile(file) {
  const kind = file.type.startsWith("image/") ? "image"
             : file.type.startsWith("video/") ? "video" : null;
  if (!kind) { setStatus("That file isn't an image or a video.", "error"); return; }

  if (selected?.objectUrl) URL.revokeObjectURL(selected.objectUrl);
  selected = { file, kind, width: 0, height: 0, duration: null, source: null, objectUrl: null };
  $("dropzone-text").textContent = file.name;
  $("title-input").value = prettyName(file.name);
  setStatus("Reading file…");

  try {
    Object.assign(selected, kind === "image" ? await readImage(file) : await readVideo(file));
  } catch {
    // Keep going without a preview; dimensions may be unknown.
  }
  if (kind === "video" && !/mp4|webm|quicktime/.test(file.type)) {
    setStatus("Heads up: MP4 (H.264 or H.265) is the safest format for the Quest browser.", "warn");
  } else {
    setStatus("");
  }
  updateDetails();
  $("upload-btn").disabled = false;
}

async function readImage(file) {
  const bmp = await createImageBitmap(file);
  return { width: bmp.width, height: bmp.height, source: bmp };
}

function readVideo(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    const done = (ok) => {
      clearTimeout(timer);
      resolve({
        width: v.videoWidth || 0,
        height: v.videoHeight || 0,
        duration: isFinite(v.duration) ? v.duration : null,
        source: ok ? v : null,
        objectUrl: url
      });
    };
    const timer = setTimeout(() => done(false), 15000);
    v.addEventListener("loadedmetadata", () => {
      v.currentTime = Math.min(1, (v.duration || 2) / 2);
    });
    v.addEventListener("seeked", () => done(true), { once: true });
    v.addEventListener("error", () => done(false));
    v.src = url;
  });
}

function updateDetails() {
  if (!selected) return;
  const projection = $("projection-select").value;
  const stereo = $("stereo-select").value;
  const { file, kind, width, height, duration, source } = selected;

  $("file-details").hidden = false;
  const parts = [kind === "video" ? "Video" : "Photo", fmtBytes(file.size)];
  if (width) parts.push(`${width}×${height}`);
  if (duration) parts.push(fmtTime(duration));
  $("file-meta").textContent = parts.join(" · ");

  const warn = $("aspect-warning");
  if (width && height) {
    const expected = expectedRatio(projection, stereo);
    const actual = width / height;
    if (Math.abs(actual / expected - 1) > 0.05) {
      warn.textContent = `This file is ${ratioLabel(actual)}, but ${projection}° ${stereo} is usually ${ratioLabel(expected)}. Check the projection and stereo settings.`;
      warn.hidden = false;
    } else {
      warn.hidden = true;
    }
  } else {
    warn.hidden = true;
  }

  const canvas = $("thumb-preview");
  $("preview-note").hidden = !!source || kind !== "video";
  canvas.hidden = !source;
  if (source) drawThumb(canvas, source, width, height, stereo);
}

function expectedRatio(projection, stereo) {
  const perEye = projection === "180" ? 1 : 2;
  if (stereo === "top-bottom") return perEye / 2;
  if (stereo === "left-right") return perEye * 2;
  return perEye;
}

function ratioLabel(r) {
  const known = [[2, "2:1"], [1, "1:1"], [4, "4:1"], [0.5, "1:2"], [16 / 9, "16:9"]];
  const hit = known.find(([v]) => Math.abs(r / v - 1) < 0.03);
  return hit ? hit[1] : `${r.toFixed(2)}:1`;
}

function drawThumb(canvas, src, w, h, stereo) {
  let sw = w, sh = h;
  if (stereo === "top-bottom") sh = h / 2;
  if (stereo === "left-right") sw = w / 2;
  canvas.width = 640;
  canvas.height = Math.min(640, Math.round(640 * sh / sw));
  canvas.getContext("2d").drawImage(src, 0, 0, sw, sh, 0, 0, canvas.width, canvas.height);
}

function prettyName(name) {
  return name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
}

/* ============ Upload ============ */

$("upload-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!selected || !isAdmin() || activeTask) return;
  const projectId = currentProjectId;
  if (!projectId || projectId === UNASSIGNED) return;
  const title = $("title-input").value.trim();
  if (!title) { setStatus("Add a title first.", "error"); $("title-input").focus(); return; }

  const id = doc(collection(db, "media")).id;
  const safeName = selected.file.name.replace(/[^\w.\-]+/g, "_");
  const mediaPath = `media/${id}/${safeName}`;
  const contentType = selected.file.type || (selected.kind === "video" ? "video/mp4" : "image/jpeg");
  let thumbPath = null;

  lockForm(true);
  try {
    let thumbUrl = null;
    if (selected.source) {
      const blob = await new Promise((r) => $("thumb-preview").toBlob(r, "image/jpeg", 0.8));
      if (blob) {
        thumbPath = `media/${id}/thumb.jpg`;
        await upload(thumbPath, blob, "image/jpeg", false);
        thumbUrl = await getDownloadURL(ref(storage, thumbPath));
      }
    }

    setStatus("Uploading…");
    await upload(mediaPath, selected.file, contentType, true);
    const url = await getDownloadURL(ref(storage, mediaPath));

    await setDoc(doc(db, "media", id), {
      projectId,
      title,
      notes: $("notes-input").value.trim(),
      kind: selected.kind,
      projection: $("projection-select").value,
      stereo: $("stereo-select").value,
      contentType,
      fileName: selected.file.name,
      size: selected.file.size,
      width: selected.width || null,
      height: selected.height || null,
      duration: selected.duration || null,
      storagePath: mediaPath,
      url,
      thumbPath,
      thumbUrl,
      uploadedBy: currentUser.email,
      uploadedByUid: currentUser.uid,
      createdAt: serverTimestamp()
    });

    resetUploadForm();
    setStatus(`Uploaded "${title}".`, "ok");
  } catch (err) {
    setStatus(err.code === "storage/canceled" ? "Upload canceled." : "Upload failed: " + err.message, "error");
    if (thumbPath) deleteObject(ref(storage, thumbPath)).catch(() => {});
  } finally {
    activeTask = null;
    lockForm(false);
  }
});

$("cancel-btn").addEventListener("click", () => activeTask?.cancel());

function upload(path, data, contentType, track) {
  return new Promise((resolve, reject) => {
    const task = uploadBytesResumable(ref(storage, path), data, {
      contentType,
      cacheControl: "public, max-age=31536000"
    });
    if (track) activeTask = task;
    task.on("state_changed", (snap) => {
      if (!track) return;
      const pct = (snap.bytesTransferred / snap.totalBytes) * 100;
      $("progress").value = pct;
      $("progress-text").textContent =
        `${pct.toFixed(0)}% · ${fmtBytes(snap.bytesTransferred)} of ${fmtBytes(snap.totalBytes)}`;
    }, reject, resolve);
  });
}

function lockForm(busy) {
  ["file-input", "title-input", "projection-select", "stereo-select", "notes-input", "upload-btn"]
    .forEach((id) => { $(id).disabled = busy; });
  $("cancel-btn").hidden = !busy;
  $("progress-wrap").hidden = !busy;
  if (busy) { $("progress").value = 0; $("progress-text").textContent = ""; }
  if (!busy && !selected) $("upload-btn").disabled = true;
}

function resetUploadForm() {
  if (selected?.objectUrl) URL.revokeObjectURL(selected.objectUrl);
  selected = null;
  $("upload-form").reset();
  $("dropzone-text").textContent = "Choose or drop a 360° photo or video";
  $("file-details").hidden = true;
  $("upload-btn").disabled = true;
  setStatus("");
}

function setStatus(msg, kind = "") {
  const el = $("upload-status");
  el.textContent = msg;
  el.className = "status " + kind;
}

/* ============ Classes (instructors) ============ */
// classes/{CODE}: { name, projectIds, active, createdBy, createdAt }
// classes/{CODE}/participants/{id}: { name, nameKey, createdAt, lastSeen }
// classes/{CODE}/names/{nameKey}: { name, createdAt }   (so a name can't be taken twice)

function watchClasses() {
  if (isAdmin() && !classesUnsub) {
    classesUnsub = onSnapshot(query(collection(db, "classes"), orderBy("createdAt", "desc")), (snap) => {
      classes = snap.docs.map((d) => ({ code: d.id, ...d.data() }));
      classesLoaded = true;
      render();
    }, (err) => showMessage("classes-message", "Couldn't load classes: " + err.message));
  } else if (!isAdmin() && classesUnsub) {
    classesUnsub();
    classesUnsub = null;
    classes = [];
    classesLoaded = false;
    classDetails.clear();
  }
}

function joinUrl(code) {
  const u = new URL("join.html", location.href);
  u.hash = "";
  u.search = code ? `?code=${code}` : "";
  return u.href;
}

function fmtDate(ts) {
  const d = ts?.toDate ? ts.toDate() : typeof ts === "number" ? new Date(ts) : null;
  if (!d) return "—";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function projectChecks(container, checkedIds, onChange) {
  container.replaceChildren();
  if (!projects.length) {
    const p = document.createElement("p");
    p.className = "muted small";
    p.textContent = "No projects yet. Create a project first.";
    container.append(p);
    return;
  }
  for (const proj of projects) {
    const label = document.createElement("label");
    label.className = "check";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = proj.id;
    box.checked = checkedIds.includes(proj.id);
    if (onChange) box.addEventListener("change", () => onChange(proj.id, box.checked, box));
    const text = document.createElement("span");
    text.textContent = proj.name + (proj.scenario?.start ? "" : " (no scenario yet)");
    label.append(box, text);
    container.append(label);
  }
}

function renderClasses() {
  const admin = isAdmin();
  $("new-class-btn").hidden = !admin;
  $("classes-intro").hidden = !admin;
  $("join-url").textContent = joinUrl().replace(/^https?:\/\//, "");
  const list = $("class-list");
  list.replaceChildren();

  if (!admin) {
    $("new-class-form").hidden = true;
    showMessage("classes-message", "Sign in as an instructor to manage classes.");
    return;
  }
  if (!classesLoaded) { showMessage("classes-message", "Loading…"); return; }
  showMessage("classes-message", classes.length ? "" : "No classes yet. Create one to get a class code for your students.");

  // Keep the new-class checklist in sync with projects (without wiping ticks).
  if ($("new-class-form").hidden) projectChecks($("new-class-projects"), []);

  for (const c of classes) list.append(classCard(c));
}

function classCard(c) {
  const card = document.createElement("div");
  card.className = "class-card" + (c.active ? "" : " closed");

  // Header: name, code, status
  const head = document.createElement("div");
  head.className = "class-head";
  const left = document.createElement("div");
  const h3 = document.createElement("h3");
  h3.textContent = c.name;
  const pill = document.createElement("span");
  pill.className = "pill " + (c.active ? "pill-open" : "pill-closed");
  pill.textContent = c.active ? "Open" : "Closed";
  h3.append(" ", pill);
  const sub = document.createElement("p");
  sub.className = "muted small";
  sub.textContent = c.active ? "Students can join with this code." : "Students can't sign in until you reopen it.";
  left.append(h3, sub);
  const code = document.createElement("div");
  code.className = "class-code";
  code.textContent = c.code;
  code.title = "Class code";
  head.append(left, code);
  card.append(head);

  // Actions
  const actions = document.createElement("div");
  actions.className = "card-actions";
  const copy = document.createElement("button");
  copy.className = "btn btn-ghost";
  copy.textContent = "Copy join link";
  copy.addEventListener("click", async () => {
    const link = joinUrl(c.code);
    try { await navigator.clipboard.writeText(link); copy.textContent = "Copied"; }
    catch { prompt("Copy this link:", link); }
    setTimeout(() => { copy.textContent = "Copy join link"; }, 1500);
  });
  const toggle = document.createElement("button");
  toggle.className = "btn btn-ghost";
  toggle.textContent = c.active ? "Close class" : "Reopen class";
  toggle.addEventListener("click", async () => {
    toggle.disabled = true;
    try { await updateDoc(doc(db, "classes", c.code), { active: !c.active }); }
    catch (e) { alert("Couldn't update: " + e.message); toggle.disabled = false; }
  });
  const del = document.createElement("button");
  del.className = "btn btn-danger";
  del.textContent = "Delete class";
  del.addEventListener("click", () => deleteClass(c, del));
  actions.append(copy, toggle, del);
  card.append(actions);

  // Scenarios included
  const scen = document.createElement("fieldset");
  scen.className = "checks-field";
  const legend = document.createElement("legend");
  legend.textContent = "Scenarios in this class";
  const checks = document.createElement("div");
  checks.className = "checks";
  projectChecks(checks, c.projectIds || [], async (projectId, on, box) => {
    box.disabled = true;
    try {
      await updateDoc(doc(db, "classes", c.code), { projectIds: on ? arrayUnion(projectId) : arrayRemove(projectId) });
    } catch (e) {
      alert("Couldn't update: " + e.message);
      box.checked = !on;
      box.disabled = false;
    }
  });
  scen.append(legend, checks);
  card.append(scen);

  // Participants
  const detail = classDetails.get(c.code);
  const part = document.createElement("div");
  part.className = "participants";
  const partHead = document.createElement("div");
  partHead.className = "participants-head";
  const ph = document.createElement("strong");
  ph.textContent = detail?.participants ? `Participants (${detail.participants.length})` : "Participants";
  const load = document.createElement("button");
  load.className = "btn btn-ghost";
  load.textContent = detail?.participants ? "Refresh" : "Show participants";
  load.disabled = !!detail?.loading;
  load.addEventListener("click", () => loadParticipants(c.code));
  partHead.append(ph, load);
  if (detail?.participants) {
    const hide = document.createElement("button");
    hide.className = "btn btn-ghost";
    hide.textContent = "Hide";
    hide.addEventListener("click", () => { classDetails.delete(c.code); render(); });
    partHead.append(hide);
  }
  part.append(partHead);

  if (detail?.participants) {
    if (!detail.participants.length) {
      const none = document.createElement("p");
      none.className = "muted small";
      none.textContent = "No one has signed in yet.";
      part.append(none);
    } else {
      const table = document.createElement("table");
      table.className = "people";
      table.innerHTML = "<thead><tr><th>Name</th><th>First signed in</th><th>Last seen</th><th></th></tr></thead>";
      const tbody = document.createElement("tbody");
      for (const p of detail.participants) {
        const tr = document.createElement("tr");
        for (const text of [p.name, fmtDate(p.createdAt), fmtDate(p.lastSeen)]) {
          const td = document.createElement("td");
          td.textContent = text;
          tr.append(td);
        }
        const td = document.createElement("td");
        const rm = document.createElement("button");
        rm.className = "btn btn-ghost btn-small";
        rm.textContent = "Remove";
        rm.title = "Removes this sign-in. They can sign up again with a new PIN.";
        rm.addEventListener("click", async () => {
          if (!confirm(`Remove ${p.name} from ${c.name}? They can sign up again with a new PIN.`)) return;
          rm.disabled = true;
          try {
            await deleteDoc(doc(db, "classes", c.code, "participants", p.id));
            if (p.nameKey) await deleteDoc(doc(db, "classes", c.code, "names", p.nameKey));
            await loadParticipants(c.code);
          } catch (e) { alert("Couldn't remove: " + e.message); rm.disabled = false; }
        });
        td.append(rm);
        tr.append(td);
        tbody.append(tr);
      }
      table.append(tbody);
      part.append(table);
    }
  }
  card.append(part);
  return card;
}

async function loadParticipants(code) {
  classDetails.set(code, { participants: classDetails.get(code)?.participants || null, loading: true });
  render();
  try {
    const snap = await getDocs(collection(db, "classes", code, "participants"));
    const people = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => a.name.localeCompare(b.name));
    classDetails.set(code, { participants: people, loading: false });
  } catch (e) {
    classDetails.set(code, { participants: null, loading: false });
    alert("Couldn't load participants: " + e.message);
  }
  render();
}

async function deleteClass(c, button) {
  if (!confirm(`Delete "${c.name}" (${c.code})? Students will no longer be able to sign in with this code, and their sign-ins are removed. This can't be undone.`)) return;
  button.disabled = true;
  try {
    for (const sub of ["participants", "names"]) {
      const snap = await getDocs(collection(db, "classes", c.code, sub));
      for (const d of snap.docs) await deleteDoc(doc(db, "classes", c.code, sub, d.id));
    }
    await deleteDoc(doc(db, "classes", c.code));
    classDetails.delete(c.code);
  } catch (e) {
    alert("Delete stopped partway: " + e.message);
    button.disabled = false;
  }
}

$("new-class-btn").addEventListener("click", () => {
  projectChecks($("new-class-projects"), []);
  $("new-class-form").hidden = false;
  $("new-class-name").focus();
});
$("new-class-cancel").addEventListener("click", () => {
  $("new-class-form").reset();
  $("new-class-form").hidden = true;
  $("new-class-status").textContent = "";
});

$("new-class-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin()) return;
  const name = $("new-class-name").value.trim();
  if (!name) { $("new-class-name").focus(); return; }
  const projectIds = [...$("new-class-projects").querySelectorAll("input:checked")].map((b) => b.value);
  const status = $("new-class-status");
  status.textContent = "Creating…";
  status.className = "status";
  try {
    let code = null;
    for (let i = 0; i < 10 && !code; i++) {
      const candidate = randomCode();
      if (!(await getDoc(doc(db, "classes", candidate))).exists()) code = candidate;
    }
    if (!code) throw new Error("Couldn't find a free code. Try again.");
    await setDoc(doc(db, "classes", code), {
      name, projectIds, active: true, createdBy: currentUser.email, createdAt: serverTimestamp()
    });
    $("new-class-form").reset();
    $("new-class-form").hidden = true;
    status.textContent = "";
  } catch (err) {
    status.textContent = "Couldn't create the class: " + err.message;
    status.className = "status error";
  }
});

/* ============ Start ============ */
route();
