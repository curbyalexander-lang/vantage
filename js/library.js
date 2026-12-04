import { auth, db, storage, isConfigured, fmtBytes, fmtTime, describeFormat } from "./firebase.js";
import { ADMIN_EMAILS } from "./firebase-config.js";
import {
  GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  collection, doc, setDoc, deleteDoc, onSnapshot, query, orderBy, serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {
  ref, uploadBytesResumable, getDownloadURL, deleteObject
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js";

const $ = (id) => document.getElementById(id);

let currentUser = null;
let selected = null;     // { file, kind, width, height, duration, source, objectUrl }
let activeTask = null;   // current resumable upload, for Cancel
let lastItems = [];

const isAdmin = (user) =>
  !!user && ADMIN_EMAILS.map((e) => e.toLowerCase()).includes((user.email || "").toLowerCase());

/* ---------- Auth ---------- */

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
    const admin = isAdmin(user);
    $("sign-in-btn").hidden = !!user;
    $("sign-out-btn").hidden = !user;
    $("user-label").textContent = user ? user.email + (admin ? "" : " (view only)") : "";
    $("upload-panel").hidden = !admin;
    renderLibrary(lastItems);
  });
}

/* ---------- File selection ---------- */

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
  if (f) handleFile(f);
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

  // Aspect-ratio check for the chosen format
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
  const perEye = projection === "180" ? 1 : 2;     // width : height for one eye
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
  if (stereo === "top-bottom") sh = h / 2;     // top half = left eye
  if (stereo === "left-right") sw = w / 2;     // left half = left eye
  canvas.width = 640;
  canvas.height = Math.min(640, Math.round(640 * sh / sw));
  canvas.getContext("2d").drawImage(src, 0, 0, sw, sh, 0, 0, canvas.width, canvas.height);
}

function prettyName(name) {
  return name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
}

/* ---------- Upload ---------- */

$("upload-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!selected || !isAdmin(currentUser) || activeTask) return;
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

    setStatus(`Uploaded "${title}".`, "ok");
    resetForm();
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

function resetForm() {
  if (selected?.objectUrl) URL.revokeObjectURL(selected.objectUrl);
  selected = null;
  $("upload-form").reset();
  $("dropzone-text").textContent = "Choose or drop a 360° photo or video";
  $("file-details").hidden = true;
  $("upload-btn").disabled = true;
}

function setStatus(msg, kind = "") {
  const el = $("upload-status");
  el.textContent = msg;
  el.className = "status " + kind;
}

/* ---------- Library ---------- */

if (isConfigured) {
  const q = query(collection(db, "media"), orderBy("createdAt", "desc"));
  onSnapshot(q, (snap) => {
    lastItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderLibrary(lastItems);
  }, (err) => {
    showLibraryMessage("Couldn't load the library: " + err.message);
  });
} else {
  showLibraryMessage("Connect Firebase to see the library.");
}

function showLibraryMessage(msg) {
  const el = $("library-message");
  el.textContent = msg;
  el.hidden = !msg;
}

function renderLibrary(items) {
  const list = $("library");
  list.replaceChildren();
  $("library-count").textContent = items.length ? `${items.length} item${items.length === 1 ? "" : "s"}` : "";
  if (isConfigured) showLibraryMessage(items.length ? "" : "No media yet.");
  const admin = isAdmin(currentUser);

  for (const item of items) {
    const li = document.createElement("li");
    li.className = "card";

    const viewUrl = `viewer.html?id=${encodeURIComponent(item.id)}`;
    const thumbLink = document.createElement("a");
    thumbLink.href = viewUrl;
    thumbLink.className = "thumb";
    if (item.thumbUrl) {
      const img = document.createElement("img");
      img.src = item.thumbUrl;
      img.alt = "";
      img.loading = "lazy";
      thumbLink.append(img);
    } else {
      thumbLink.textContent = item.kind === "video" ? "360° video" : "360° photo";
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
      del.addEventListener("click", () => deleteItem(item, del));
      actions.append(del);
    }

    body.append(actions);
    li.append(thumbLink, body);
    list.append(li);
  }
}

async function deleteItem(item, button) {
  if (!confirm(`Delete "${item.title}"? This removes the file and can't be undone.`)) return;
  button.disabled = true;
  try {
    const ignoreMissing = (e) => { if (e.code !== "storage/object-not-found") throw e; };
    await deleteObject(ref(storage, item.storagePath)).catch(ignoreMissing);
    if (item.thumbPath) await deleteObject(ref(storage, item.thumbPath)).catch(ignoreMissing);
    await deleteDoc(doc(db, "media", item.id));
  } catch (e) {
    alert("Delete failed: " + e.message);
    button.disabled = false;
  }
}
