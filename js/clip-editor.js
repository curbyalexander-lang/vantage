// Clip editor: starting view and hotspots for one photo or video.
import * as THREE from "three";
import { auth, db, storage, isConfigured, fmtTime } from "./firebase.js";
import { ADMIN_EMAILS } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { doc, getDoc, updateDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { ref, uploadBytesResumable, getDownloadURL, deleteObject } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js";
import { makeSphereMeshes, vectorToYawPitch, yawPitchToVector } from "./sphere.js";
import { HOTSPOT_TYPES, typeLabel, newHotspot, createHotspotLayer, isActive } from "./hotspots.js";

const $ = (id) => document.getElementById(id);
const mediaId = new URLSearchParams(location.search).get("id");
const isAdmin = (u) => !!u && ADMIN_EMAILS.map((e) => e.toLowerCase()).includes((u.email || "").toLowerCase());

let item = null;             // the media document
let hotspots = [];           // working copy
let view = { yaw: 0, pitch: 0 };
let selectedId = null;
let dirty = false;
let savedPaths = new Set();  // storage files referenced by the last saved version
const uploadedPaths = new Set();
let video = null;
let scene3d = null;

function message(text) {
  $("clip-message").textContent = text;
  $("clip-message").hidden = false;
}

/* ============ Load ============ */

if (!isConfigured) message("Firebase isn't connected yet. Add your config in js/firebase-config.js.");
else if (!mediaId) message("No clip selected. Open a project and choose Edit clip on a photo or video.");
else onAuthStateChanged(auth, (user) => {
  if (!isAdmin(user)) {
    message("Sign in as an instructor on the main page to edit clips.");
    $("clip-main").hidden = true;
    return;
  }
  if (!item) load();
});

async function load() {
  const snap = await getDoc(doc(db, "media", mediaId));
  if (!snap.exists()) return message("This clip wasn't found. It may have been deleted.");
  item = { id: snap.id, ...snap.data() };
  hotspots = structuredClone(item.hotspots || []);
  view = { yaw: item.view?.yaw || 0, pitch: item.view?.pitch || 0 };
  savedPaths = pathsIn(hotspots);

  document.title = `${item.title} · Edit clip`;
  $("clip-title").textContent = item.title;
  $("preview-link").href = `viewer.html?id=${encodeURIComponent(mediaId)}`;
  if (item.projectId) $("back-link").href = `index.html#/project/${encodeURIComponent(item.projectId)}`;
  $("new-type").replaceChildren(...HOTSPOT_TYPES.map((t) => new Option(t.label, t.value)));
  $("clip-main").hidden = false;

  scene3d = createEditorScene();
  try {
    await scene3d.loadMedia(item);
  } catch (e) {
    message(e.message);
  }
  scene3d.lookAt(view.yaw, view.pitch);
  updateViewLabel();
  renderList();
  renderTimeline();
}

const pathsIn = (list) => new Set(list.flatMap((h) => [h.imagePath, h.videoPath]).filter(Boolean));

/* ============ 3D view ============ */

function createEditorScene() {
  const box = $("viewport");
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  box.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 2000);
  camera.rotation.order = "YXZ";
  camera.layers.enable(1);
  const sphere = new THREE.Group();
  scene.add(sphere);
  const layer = createHotspotLayer();
  scene.add(layer.group);
  const startMarker = makeStartMarker();
  scene.add(startMarker);

  let lon = 0, lat = 0;   // camera yaw (right-positive) and pitch, degrees
  const raycaster = new THREE.Raycaster();
  const mouse = new THREE.Vector2();

  function resize() {
    const w = box.clientWidth, h = box.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(box);
  resize();

  function setMouse(e) {
    const r = renderer.domElement.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(mouse, camera);
  }

  // Drag: a hotspot moves it; empty space turns the view.
  const canvas = renderer.domElement;
  let mode = null, px = 0, py = 0, moved = 0, dragSpot = null;
  canvas.addEventListener("pointerdown", (e) => {
    setMouse(e);
    canvas.setPointerCapture(e.pointerId);
    px = e.clientX; py = e.clientY; moved = 0;
    const hit = layer.hitTest(raycaster, { editor: true });
    if (hit) {
      mode = "spot";
      dragSpot = hit.hotspot;
      select(dragSpot.id);
    } else {
      mode = "look";
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    setMouse(e);
    if (!mode) {
      const hit = layer.hitTest(raycaster, { editor: true });
      canvas.style.cursor = hit ? "grab" : "";
      layer.setHover(hit ? hit.hotspot.id : null);
      return;
    }
    const dx = e.clientX - px, dy = e.clientY - py;
    moved += Math.abs(dx) + Math.abs(dy);
    px = e.clientX; py = e.clientY;
    if (mode === "look") {
      const k = camera.fov / box.clientHeight;
      lon -= dx * k;
      lat = THREE.MathUtils.clamp(lat + dy * k, -85, 85);
    } else if (mode === "spot" && moved > 2) {
      canvas.style.cursor = "grabbing";
      const { yaw, pitch } = vectorToYawPitch(raycaster.ray.direction);
      dragSpot.yaw = yaw;
      dragSpot.pitch = THREE.MathUtils.clamp(pitch, -85, 85);
      layer.move(dragSpot);
      updatePositionFields(dragSpot);
      markDirty();
    }
  });
  const end = () => {
    if (mode === "look" && moved < 4) select(null);   // click on empty space
    mode = null;
    dragSpot = null;
    canvas.style.cursor = "";
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    camera.fov = THREE.MathUtils.clamp(camera.fov + e.deltaY * 0.05, 30, 100);
    camera.updateProjectionMatrix();
  }, { passive: false });

  renderer.setAnimationLoop(() => {
    camera.rotation.y = THREE.MathUtils.degToRad(-lon);
    camera.rotation.x = THREE.MathUtils.degToRad(lat);
    camera.updateMatrixWorld();
    layer.update(camera, video ? video.currentTime : null, { editor: true });
    yawPitchToVector(view.yaw, view.pitch, 12, startMarker.position);
    startMarker.lookAt(camera.position);
    renderer.render(scene, camera);
  });

  return {
    layer,
    async loadMedia(it) {
      let texture;
      if (it.kind === "video") {
        video = document.createElement("video");
        video.crossOrigin = "anonymous";
        video.playsInline = true;
        video.preload = "auto";
        video.muted = false;
        video.src = it.url;
        texture = new THREE.VideoTexture(video);
        setupVideoBar();
      } else {
        texture = await new Promise((resolve, reject) => new THREE.TextureLoader().load(it.url, resolve, undefined,
          () => reject(new Error("The image couldn't be loaded. Check the Storage CORS setting (README, step 6)."))));
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      sphere.add(...makeSphereMeshes(it, new THREE.MeshBasicMaterial({ map: texture })));
      layer.setHotspots(hotspots);
    },
    lookAt(yaw, pitch) { lon = yaw; lat = pitch; },
    current() { return { yaw: Math.round(lon * 10) / 10, pitch: Math.round(lat * 10) / 10 }; },
    centerDirection() { return { yaw: Math.round(lon * 10) / 10, pitch: Math.round(THREE.MathUtils.clamp(lat, -85, 85) * 10) / 10 }; }
  };
}

function makeStartMarker() {
  const c = document.createElement("canvas");
  c.width = 360; c.height = 220;
  const ctx = c.getContext("2d");
  ctx.strokeStyle = "#ffcf33";
  ctx.lineWidth = 8;
  ctx.setLineDash([22, 14]);
  ctx.strokeRect(8, 8, 344, 150);
  ctx.setLineDash([]);
  ctx.fillStyle = "rgba(0,0,0,0.6)";
  ctx.fillRect(60, 168, 240, 46);
  ctx.fillStyle = "#ffcf33";
  ctx.font = "600 30px system-ui, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("Starting view", 180, 191);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.2), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthTest: false }));
  m.renderOrder = 4;
  return m;
}

/* ============ Starting view ============ */

$("set-view-btn").addEventListener("click", () => {
  view = scene3d.current();
  updateViewLabel();
  markDirty();
});
$("go-view-btn").addEventListener("click", () => scene3d.lookAt(view.yaw, view.pitch));

function updateViewLabel() {
  const dir = (v, pos, neg) => (Math.abs(v) < 0.5 ? "" : `${Math.abs(Math.round(v))}° ${v > 0 ? pos : neg}`);
  const parts = [dir(view.yaw, "right", "left"), dir(view.pitch, "up", "down")].filter(Boolean);
  $("view-label").textContent = parts.length ? `Opens facing ${parts.join(", ")} of the image's center.` : "Opens facing the center of the image.";
}

/* ============ Hotspot list ============ */

$("add-btn").addEventListener("click", () => {
  const { yaw, pitch } = scene3d.centerDirection();
  const h = newHotspot($("new-type").value, yaw, pitch);
  if (video && isFinite(video.currentTime) && video.currentTime > 0.5) h.start = Math.round(video.currentTime * 10) / 10;
  hotspots.push(h);
  scene3d.layer.setHotspots(hotspots);
  select(h.id);
  markDirty();
  renderList();
  renderTimeline();
});

function select(id) {
  selectedId = id;
  scene3d.layer.setSelected(id);
  renderList();
  renderForm();
  renderTimeline();
}

function renderList() {
  const list = $("hotspot-list");
  list.replaceChildren();
  $("no-hotspots").hidden = hotspots.length > 0;
  for (const h of hotspots) {
    const li = document.createElement("li");
    li.className = h.id === selectedId ? "selected" : "";
    const b = document.createElement("button");
    b.type = "button";
    const name = document.createElement("strong");
    name.textContent = h.title || h.question || "(untitled)";
    const meta = document.createElement("span");
    meta.className = "muted small";
    meta.textContent = typeLabel(h.type) + (video ? ` · ${timeRange(h)}` : "");
    b.append(name, meta);
    b.addEventListener("click", () => {
      select(h.id);
      scene3d.lookAt(h.yaw, h.pitch);
      if (video && h.start != null && !isActive(h, video.currentTime)) video.currentTime = h.start;
    });
    li.append(b);
    list.append(li);
  }
}

const timeRange = (h) => (h.start == null && h.end == null ? "whole video"
  : `${h.start == null ? "start" : fmtTime(h.start)}–${h.end == null ? "end" : fmtTime(h.end)}`);

/* ============ Hotspot form ============ */

function renderForm() {
  const form = $("hotspot-form");
  form.replaceChildren();
  const h = hotspots.find((x) => x.id === selectedId);
  form.hidden = !h;
  if (!h) return;

  const head = document.createElement("div");
  head.className = "panel-head";
  const h3 = document.createElement("h3");
  h3.textContent = "Edit hotspot";
  const del = button("Delete", "btn btn-danger btn-small", () => {
    if (!confirm("Delete this hotspot?")) return;
    hotspots = hotspots.filter((x) => x.id !== h.id);
    scene3d.layer.setHotspots(hotspots);
    markDirty();
    select(null);
  });
  head.append(h3, del);
  form.append(head);

  // Type
  const type = document.createElement("select");
  for (const t of HOTSPOT_TYPES) type.append(new Option(t.label, t.value));
  type.value = h.type;
  type.addEventListener("change", () => {
    h.type = type.value;
    if ((h.type === "poll" || h.type === "quiz") && h.options.length < 2) h.options = ["", ""];
    changed(h, true);
  });
  form.append(field("Type", type));

  // Title
  form.append(field(h.type === "label" ? "Label text" : "Title", input(h.title, (v) => { h.title = v; changed(h); }, 120,
    h.type === "label" ? "Shown in the scene" : "Shown under the marker")));

  // Timing (video only)
  if (video) form.append(timingFields(h));

  // Type-specific content
  if (h.type === "info") {
    form.append(field("Text", textarea(h.text, (v) => { h.text = v; changed(h); }, 800)));
    form.append(imageField(h));
  } else if (h.type === "link") {
    form.append(field("Link address", input(h.linkUrl, (v) => { h.linkUrl = v.trim(); changed(h); }, 500, "https://…", "url")));
    form.append(field("Description (optional)", textarea(h.text, (v) => { h.text = v; changed(h); }, 400)));
    form.append(imageField(h));
    form.append(note("Opening a link takes the student out of VR into a browser tab."));
  } else if (h.type === "video") {
    form.append(field("Description (optional)", textarea(h.text, (v) => { h.text = v; changed(h); }, 400)));
    form.append(videoField(h));
  } else if (h.type === "poll" || h.type === "quiz") {
    form.append(field("Question", textarea(h.question, (v) => { h.question = v; changed(h); }, 300)));
    form.append(optionsField(h));
    if (h.type === "quiz") {
      form.append(field("Explanation shown after answering (optional)", textarea(h.explanation, (v) => { h.explanation = v; changed(h); }, 500)));
    }
    form.append(note(h.type === "poll" ? "Each student's answer is saved with their responses." : "Each answer, and whether it was right, is saved with the student's responses."));
  }

  // Position
  const pos = document.createElement("p");
  pos.className = "small muted";
  pos.id = "pos-label";
  form.append(pos);
  updatePositionFields(h);
  form.append(button("Move to center of view", "btn btn-ghost btn-small", () => {
    Object.assign(h, scene3d.centerDirection());
    scene3d.layer.move(h);
    updatePositionFields(h);
    markDirty();
  }));
}

function updatePositionFields(h) {
  const el = $("pos-label");
  if (el && h.id === selectedId) el.textContent = `Position: ${h.yaw}° across, ${h.pitch}° up. Drag the marker in the view to move it.`;
}

function changed(h, rebuildForm = false) {
  scene3d.layer.refresh(h);
  markDirty();
  renderList();
  renderTimeline();
  if (rebuildForm) renderForm();
}

function timingFields(h) {
  const wrap = document.createElement("fieldset");
  wrap.className = "timing";
  const legend = document.createElement("legend");
  legend.textContent = "When it shows";
  wrap.append(legend);

  const whole = document.createElement("label");
  whole.className = "check";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = h.start == null && h.end == null;
  box.addEventListener("change", () => {
    if (box.checked) { h.start = null; h.end = null; }
    else { h.start = Math.round((video.currentTime || 0) * 10) / 10; h.end = null; }
    changed(h, true);
  });
  whole.append(box, " The whole video");
  wrap.append(whole);

  if (!(h.start == null && h.end == null)) {
    for (const [key, label] of [["start", "Appears at"], ["end", "Disappears at"]]) {
      const row = document.createElement("div");
      row.className = "time-row";
      const lab = document.createElement("span");
      lab.className = "small";
      lab.textContent = label;
      const inp = document.createElement("input");
      inp.type = "text";
      inp.inputMode = "decimal";
      inp.value = h[key] == null ? "" : fmtSeconds(h[key]);
      inp.placeholder = key === "start" ? "start" : "end";
      inp.addEventListener("change", () => {
        const v = parseTime(inp.value);
        h[key] = v;
        inp.value = v == null ? "" : fmtSeconds(v);
        fixOrder(h);
        changed(h);
      });
      const now = button("Use current time", "btn btn-ghost btn-small", () => {
        h[key] = Math.round(video.currentTime * 10) / 10;
        inp.value = fmtSeconds(h[key]);
        fixOrder(h);
        changed(h);
      });
      row.append(lab, inp, now);
      wrap.append(row);
    }
    wrap.append(note("Times are minutes:seconds, like 1:05.5. Leave a box empty for the start or end of the video."));
  }
  return wrap;
}

function fixOrder(h) {
  if (h.start != null && h.end != null && h.end < h.start) [h.start, h.end] = [h.end, h.start];
}
const fmtSeconds = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
function parseTime(text) {
  const t = String(text).trim();
  if (!t) return null;
  const parts = t.split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  const secs = parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0];
  return Math.max(0, Math.round(secs * 10) / 10);
}

function optionsField(h) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const label = document.createElement("div");
  label.textContent = h.type === "quiz" ? "Answer options (mark the right one)" : "Answer options";
  wrap.append(label);
  h.options.forEach((opt, i) => {
    const row = document.createElement("div");
    row.className = "option-row";
    if (h.type === "quiz") {
      const r = document.createElement("input");
      r.type = "radio";
      r.name = `correct-${h.id}`;
      r.checked = Number(h.correct) === i;
      r.title = "Correct answer";
      r.addEventListener("change", () => { h.correct = i; markDirty(); });
      row.append(r);
    }
    row.append(input(opt, (v) => { h.options[i] = v; markDirty(); }, 120, `Option ${i + 1}`));
    if (h.options.length > 2) {
      row.append(button("×", "btn btn-ghost btn-icon", () => {
        h.options.splice(i, 1);
        if (Number(h.correct) >= h.options.length) h.correct = 0;
        else if (Number(h.correct) > i) h.correct -= 1;
        changed(h, true);
      }));
    }
    wrap.append(row);
  });
  if (h.options.length < 6) {
    wrap.append(button("+ Add option", "btn btn-ghost btn-small", () => { h.options.push(""); changed(h, true); }));
  }
  return wrap;
}

function imageField(h) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const label = document.createElement("div");
  label.textContent = "Image (optional)";
  wrap.append(label);
  if (h.imageUrl) {
    const img = document.createElement("img");
    img.src = h.imageUrl;
    img.alt = "";
    img.className = "hotspot-img";
    wrap.append(img, button("Remove image", "btn btn-ghost btn-small", () => {
      h.imageUrl = ""; h.imagePath = ""; h.imageAspect = null;
      changed(h, true);
    }));
  }
  wrap.append(fileInput("image/*", async (file, status) => {
    const { url, path } = await uploadAsset(h, file, status);
    const aspect = await new Promise((res) => { const i = new Image(); i.onload = () => res(i.width / i.height); i.onerror = () => res(null); i.src = URL.createObjectURL(file); });
    h.imageUrl = url; h.imagePath = path; h.imageAspect = aspect;
    changed(h, true);
  }));
  return wrap;
}

function videoField(h) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const label = document.createElement("div");
  label.textContent = "Video (MP4)";
  wrap.append(label);
  if (h.videoUrl) {
    const v = document.createElement("video");
    v.src = h.videoUrl;
    v.controls = true;
    v.className = "hotspot-img";
    wrap.append(v, button("Remove video", "btn btn-ghost btn-small", () => {
      h.videoUrl = ""; h.videoPath = "";
      changed(h, true);
    }));
  }
  wrap.append(fileInput("video/mp4,video/webm,video/quicktime", async (file, status) => {
    const { url, path } = await uploadAsset(h, file, status);
    h.videoUrl = url; h.videoPath = path;
    changed(h, true);
  }));
  const or = document.createElement("div");
  or.className = "small muted";
  or.textContent = "Or paste a direct link to an .mp4 file:";
  wrap.append(or, input(h.videoPath ? "" : h.videoUrl, (v) => { h.videoUrl = v.trim(); h.videoPath = ""; markDirty(); }, 500, "https://…/clip.mp4", "url"));
  wrap.append(note("YouTube and Vimeo players can't run inside VR. For those, use a Link hotspot."));
  return wrap;
}

async function uploadAsset(h, file, status) {
  const safe = file.name.replace(/[^\w.\-]+/g, "_");
  const path = `media/${mediaId}/hotspots/${h.id}-${Date.now()}-${safe}`;
  await new Promise((resolve, reject) => {
    const task = uploadBytesResumable(ref(storage, path), file, { contentType: file.type, cacheControl: "public, max-age=31536000" });
    task.on("state_changed", (s) => { status.textContent = `Uploading… ${Math.round((s.bytesTransferred / s.totalBytes) * 100)}%`; }, reject, resolve);
  });
  uploadedPaths.add(path);
  return { url: await getDownloadURL(ref(storage, path)), path };
}

/* ============ Timeline (video) ============ */

function renderTimeline() {
  const tl = $("timeline");
  if (!video) return;
  tl.hidden = false;
  tl.replaceChildren();
  const dur = video.duration;
  if (!isFinite(dur) || dur <= 0) return;
  const playhead = document.createElement("div");
  playhead.className = "playhead";
  playhead.id = "playhead";
  tl.append(playhead);
  for (const h of hotspots) {
    const row = document.createElement("div");
    row.className = "tl-row" + (h.id === selectedId ? " selected" : "");
    const name = document.createElement("span");
    name.className = "tl-name small";
    name.textContent = h.title || h.question || typeLabel(h.type);
    const track = document.createElement("div");
    track.className = "tl-track";
    const bar = document.createElement("div");
    bar.className = "tl-bar";
    const s = h.start ?? 0, e = h.end ?? dur;
    bar.style.left = `${(s / dur) * 100}%`;
    bar.style.width = `${Math.max(0.5, ((e - s) / dur) * 100)}%`;
    track.append(bar);
    row.append(name, track);
    row.addEventListener("click", () => { select(h.id); video.currentTime = h.start ?? 0; });
    tl.append(row);
  }
  if (!hotspots.length) {
    const p = document.createElement("p");
    p.className = "small muted";
    p.textContent = "Hotspot timing appears here.";
    tl.append(p);
  }
}

function setupVideoBar() {
  $("video-bar").hidden = false;
  const play = $("v-play"), seek = $("v-seek"), label = $("v-time");
  let seeking = false;
  play.addEventListener("click", () => { if (video.paused) video.play().catch(() => {}); else video.pause(); });
  seek.addEventListener("input", () => { seeking = true; if (isFinite(video.duration)) video.currentTime = (seek.value / 1000) * video.duration; });
  seek.addEventListener("change", () => { seeking = false; });
  video.addEventListener("loadedmetadata", () => { renderTimeline(); renderList(); });
  setInterval(() => {
    play.textContent = video.paused ? "Play" : "Pause";
    if (!isFinite(video.duration)) return;
    if (!seeking) seek.value = String((video.currentTime / video.duration) * 1000);
    label.textContent = `${fmtSeconds(video.currentTime)} / ${fmtSeconds(video.duration)}`;
    const ph = $("playhead");
    if (ph) ph.style.left = `calc(var(--tl-name) + (100% - var(--tl-name)) * ${video.currentTime / video.duration})`;
  }, 100);
}

/* ============ Save ============ */

function markDirty() {
  dirty = true;
  $("save-btn").disabled = false;
  $("save-status").textContent = "Unsaved changes";
}

$("save-btn").addEventListener("click", save);
window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); if (dirty) save(); }
});
window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

async function save() {
  $("save-btn").disabled = true;
  $("save-status").textContent = "Saving…";
  const clean = hotspots.map((h) => {
    const base = {
      id: h.id, type: h.type, yaw: h.yaw, pitch: h.pitch,
      start: h.start ?? null, end: h.end ?? null,
      title: (h.title || "").trim(), text: (h.text || "").trim(),
      imageUrl: "", imagePath: "", imageAspect: null, linkUrl: "", videoUrl: "", videoPath: "",
      question: "", options: [], correct: 0, explanation: ""
    };
    if (h.type === "info" || h.type === "link") Object.assign(base, { imageUrl: h.imageUrl || "", imagePath: h.imagePath || "", imageAspect: h.imageAspect ?? null });
    if (h.type === "link") base.linkUrl = h.linkUrl || "";
    if (h.type === "video") Object.assign(base, { videoUrl: h.videoUrl || "", videoPath: h.videoPath || "" });
    if (h.type === "poll" || h.type === "quiz") Object.assign(base, {
      question: (h.question || "").trim(),
      options: h.options.map((o) => (o || "").trim()),
      correct: Number(h.correct) || 0,
      explanation: (h.explanation || "").trim()
    });
    return base;
  });
  try {
    await updateDoc(doc(db, "media", mediaId), { view, hotspots: clean });
    // Remove uploaded files nothing points to any more.
    const keep = pathsIn(clean);
    for (const p of new Set([...savedPaths, ...uploadedPaths])) {
      if (!keep.has(p)) deleteObject(ref(storage, p)).catch(() => {});
    }
    savedPaths = keep;
    uploadedPaths.clear();
    dirty = false;
    $("save-status").textContent = `Saved at ${new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  } catch (e) {
    $("save-btn").disabled = false;
    $("save-status").textContent = "Couldn't save: " + e.message;
  }
}

/* ============ Small helpers ============ */

function field(labelText, control) {
  const label = document.createElement("label");
  label.className = "field";
  label.append(labelText, control);
  return label;
}
function input(value, onInput, max = 200, placeholder = "", type = "text") {
  const el = document.createElement("input");
  el.type = type;
  el.maxLength = max;
  el.value = value || "";
  el.placeholder = placeholder;
  el.addEventListener("input", () => onInput(el.value));
  return el;
}
function textarea(value, onInput, max = 500) {
  const el = document.createElement("textarea");
  el.rows = 3;
  el.maxLength = max;
  el.value = value || "";
  el.addEventListener("input", () => onInput(el.value));
  return el;
}
function button(text, className, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.textContent = text;
  b.addEventListener("click", onClick);
  return b;
}
function note(text) {
  const p = document.createElement("p");
  p.className = "small muted";
  p.textContent = text;
  return p;
}
function fileInput(accept, onFile) {
  const wrap = document.createElement("div");
  wrap.className = "file-row";
  const inp = document.createElement("input");
  inp.type = "file";
  inp.accept = accept;
  const status = document.createElement("span");
  status.className = "small muted";
  inp.addEventListener("change", async () => {
    const f = inp.files[0];
    if (!f) return;
    inp.disabled = true;
    try { await onFile(f, status); status.textContent = ""; }
    catch (e) { status.textContent = "Upload failed: " + e.message; }
    finally { inp.disabled = false; inp.value = ""; }
  });
  wrap.append(inp, status);
  return wrap;
}
