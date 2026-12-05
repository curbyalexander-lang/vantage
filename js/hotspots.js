// Hotspots: markers placed in the 360 scene that reveal content when selected.
// Stored on each media document as `hotspots: [...]`, positioned by yaw/pitch (see sphere.js).
import * as THREE from "three";
import { yawPitchToVector } from "./sphere.js";

export const HOTSPOT_TYPES = [
  { value: "info",  label: "Info (text and/or image)" },
  { value: "label", label: "Label (always shown, not clickable)" },
  { value: "link",  label: "Link" },
  { value: "video", label: "Video" },
  { value: "poll",  label: "Poll" },
  { value: "quiz",  label: "Quiz" }
];
export const typeLabel = (t) => HOTSPOT_TYPES.find((x) => x.value === t)?.label.split(" (")[0] || t;

const ACCENT = "#4d1979";
const FONT = 'system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
const MARKER_DISTANCE = 10;    // metres from the viewer
const PX_TO_M = 0.0034;        // canvas pixels to metres at that distance (icon about 4°, text about 1.2°)

export function newHotspot(type, yaw, pitch) {
  return {
    id: Math.random().toString(36).slice(2, 10),
    type,
    yaw: Math.round(yaw * 10) / 10,
    pitch: Math.round(pitch * 10) / 10,
    start: null,          // seconds; null = from the start of the video
    end: null,            // seconds; null = until the end
    title: type === "label" ? "Label" : "",
    text: "",
    imageUrl: "", imagePath: "", imageAspect: null,
    linkUrl: "",
    videoUrl: "", videoPath: "",
    question: "",
    options: type === "poll" || type === "quiz" ? ["", ""] : [],
    correct: 0,            // quiz: index of the right option
    explanation: ""
  };
}

/** Is this hotspot showing at `time` (seconds)? Photos pass time = null. */
export function isActive(h, time) {
  if (time == null) return true;
  if (h.start != null && time < h.start) return false;
  if (h.end != null && time > h.end) return false;
  return true;
}

/* ---------- Marker drawing ---------- */

function drawIcon(ctx, type, cx, cy, r, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const s = r * 0.5;
  if (type === "info") {
    ctx.font = `700 ${r * 1.15}px Georgia, serif`;
    ctx.fillText("i", cx, cy + r * 0.04);
  } else if (type === "quiz") {
    ctx.font = `700 ${r * 1.1}px ${FONT}`;
    ctx.fillText("?", cx, cy + r * 0.04);
  } else if (type === "video") {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.6, cy - s * 0.85);
    ctx.lineTo(cx + s * 0.9, cy);
    ctx.lineTo(cx - s * 0.6, cy + s * 0.85);
    ctx.closePath();
    ctx.fill();
  } else if (type === "poll") {
    const w = s * 0.42, gap = s * 0.2;
    [[0.7], [1.6], [1.1]].forEach(([h], i) => {
      const x = cx - (w * 1.5 + gap) + i * (w + gap);
      ctx.fillRect(x, cy + s * 0.9 - h * s, w, h * s);
    });
  } else if (type === "link") {
    ctx.lineWidth = r * 0.16;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.7, cy + s * 0.7);
    ctx.lineTo(cx + s * 0.7, cy - s * 0.7);
    ctx.moveTo(cx - s * 0.1, cy - s * 0.7);
    ctx.lineTo(cx + s * 0.7, cy - s * 0.7);
    ctx.lineTo(cx + s * 0.7, cy + s * 0.1);
    ctx.stroke();
  }
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width <= maxWidth || !line) line = t;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, "") + "…";
  }
  return lines;
}

function makeMarker(h, { selected = false, hover = false } = {}) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  if (h.type === "label") {
    const font = `600 60px ${FONT}`;
    ctx.font = font;
    const lines = wrapLines(ctx, h.title || "Label", 840, 3);
    const w = Math.min(920, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 64);
    canvas.width = Math.ceil(w);
    canvas.height = lines.length * 72 + 40;
    ctx.font = font;
    ctx.beginPath();
    ctx.roundRect(4, 4, canvas.width - 8, canvas.height - 8, 24);
    ctx.fillStyle = "rgba(20, 12, 30, 0.78)";
    ctx.fill();
    if (selected) { ctx.lineWidth = 8; ctx.strokeStyle = "#ffcf33"; ctx.stroke(); }
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    lines.forEach((l, i) => ctx.fillText(l, canvas.width / 2, 22 + i * 72));
  } else {
    // Round button with an icon, and the title underneath.
    const size = 256;
    ctx.font = `600 60px ${FONT}`;
    const lines = h.title ? wrapLines(ctx, h.title, 840, 2) : [];
    canvas.width = 920;
    canvas.height = size + (lines.length ? lines.length * 72 + 28 : 0);
    const cx = canvas.width / 2, cy = size / 2, r = size * 0.4;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 10, 0, Math.PI * 2);
    ctx.fillStyle = selected ? "#ffcf33" : "rgba(255,255,255,0.55)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = hover ? "#ffffff" : ACCENT;
    ctx.fill();
    drawIcon(ctx, h.type, cx, cy, r, hover ? ACCENT : "#ffffff");
    if (lines.length) {
      ctx.font = `600 60px ${FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const boxW = Math.min(900, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 40);
      ctx.beginPath();
      ctx.roundRect(cx - boxW / 2, size + 4, boxW, lines.length * 72 + 20, 16);
      ctx.fillStyle = "rgba(20, 12, 30, 0.72)";
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      lines.forEach((l, i) => ctx.fillText(l, cx, size + 14 + i * 72));
    }
  }
  const worldW = canvas.width * PX_TO_M;
  const worldH = canvas.height * PX_TO_M;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(worldW, worldH), material);
  mesh.renderOrder = 5;
  // Round markers: keep the clickable centre at the hotspot point (title hangs below).
  if (h.type !== "label") {
    mesh.geometry.translate(0, -(worldH / 2 - 128 * PX_TO_M), 0);
    // Only the round icon is clickable, not the empty space around the title.
    const hit = new THREE.Mesh(new THREE.CircleGeometry(115 * PX_TO_M, 24), new THREE.MeshBasicMaterial({ visible: false }));
    mesh.add(hit);
    mesh.userData.hit = hit;
  }
  return mesh;
}

/* ---------- Layer of markers ---------- */

function disposeMarker(m) {
  m.parent?.remove(m);
  m.geometry.dispose();
  m.material.map.dispose();
  m.material.dispose();
  if (m.userData.hit) { m.userData.hit.geometry.dispose(); m.userData.hit.material.dispose(); }
}

export function createHotspotLayer() {
  const group = new THREE.Group();
  let list = [];
  const meshes = new Map();   // id -> mesh
  let hoverId = null, selectedId = null;
  const camPos = new THREE.Vector3();

  function rebuild(h) {
    const old = meshes.get(h.id);
    if (old) disposeMarker(old);
    const mesh = makeMarker(h, { selected: h.id === selectedId, hover: h.id === hoverId });
    mesh.userData.hotspot = h;
    if (mesh.userData.hit) mesh.userData.hit.userData.hotspot = h;
    yawPitchToVector(h.yaw, h.pitch, MARKER_DISTANCE, mesh.position);
    meshes.set(h.id, mesh);
    group.add(mesh);
  }

  return {
    group,
    setHotspots(next) {
      for (const m of meshes.values()) disposeMarker(m);
      meshes.clear();
      list = (next || []).filter((h) => h && h.id);
      list.forEach(rebuild);
    },
    refresh(h) { if (meshes.has(h.id)) rebuild(h); },
    move(h) { const m = meshes.get(h.id); if (m) yawPitchToVector(h.yaw, h.pitch, MARKER_DISTANCE, m.position); },
    setSelected(id) {
      const prev = selectedId;
      selectedId = id;
      for (const h of list) if (h.id === prev || h.id === id) rebuild(h);
    },
    setHover(id) {
      if (id === hoverId) return;
      const prev = hoverId;
      hoverId = id;
      for (const h of list) if (h.id === prev || h.id === id) rebuild(h);
    },
    /**
     * Call every frame. time = video time in seconds, or null for photos.
     * editor = true shows hotspots outside their time window faded instead of hidden.
     */
    update(camera, time, { editor = false } = {}) {
      camera.getWorldPosition(camPos);
      for (const h of list) {
        const m = meshes.get(h.id);
        if (!m) continue;
        const active = isActive(h, time);
        m.visible = active || editor;
        m.material.opacity = active ? 1 : 0.35;
        m.userData.clickable = active && h.type !== "label";
        m.lookAt(camPos);
      }
    },
    /** Returns { hotspot, distance } for clickable markers; editor = true includes labels and faded ones. */
    hitTest(raycaster, { editor = false } = {}) {
      group.updateMatrixWorld(true);
      const targets = [...meshes.values()].filter((m) => m.visible && (editor || m.userData.clickable)).map((m) => m.userData.hit || m);
      const hit = raycaster.intersectObjects(targets, false)[0];
      return hit ? { hotspot: hit.object.userData.hotspot, distance: hit.distance } : null;
    },
    anyClickable() {
      for (const m of meshes.values()) if (m.visible && m.userData.clickable) return true;
      return false;
    }
  };
}

/* ---------- Content shown when a hotspot is opened (player) ---------- */

const textureCache = new Map();
function loadImageTexture(url) {
  if (!textureCache.has(url)) {
    textureCache.set(url, new Promise((resolve) => {
      new THREE.TextureLoader().load(url, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        resolve({ texture: t, aspect: t.image.width / t.image.height });
      }, undefined, () => resolve(null));
    }));
  }
  return textureCache.get(url);
}

/**
 * Opens a hotspot on the stage's panel. Pauses the 360 video while it's open.
 * onAnswer({ type, question, answer, correct }) is called for polls and quizzes.
 * Resolves when the student closes it.
 */
export async function openHotspot(stage, h, { onAnswer = () => {}, onOpenLink = null } = {}) {
  const video = stage.video;
  const wasPlaying = video && !video.paused;
  if (wasPlaying) video.pause();
  const previous = stage.panel.visible ? stage.panelOpts : null;

  let image = null;
  if (h.imageUrl && (h.type === "info" || h.type === "link")) image = await loadImageTexture(h.imageUrl);

  return new Promise((resolve) => {
    let clip = null;   // video hotspot element
    const close = () => {
      if (clip) { clip.video.pause(); clip.video.removeAttribute("src"); clip.video.load(); clip.texture.dispose(); clip = null; }
      if (previous) stage.showPanel(previous, false);
      else stage.panel.hide();
      if (wasPlaying) video.play().catch(() => {});
      resolve();
    };
    const closeBtn = { label: "Close", onSelect: close };
    const show = (opts) => stage.showPanel(opts, !stage.panel.visible || !previous ? true : false);

    switch (h.type) {
      case "info":
        show({ title: "Information", text: h.title || "", body: h.text || "", media: image, footer: [closeBtn] });
        break;

      case "link":
        show({
          title: "Link", text: h.title || "Open link", body: [h.text, h.linkUrl].filter(Boolean).join("\n"), media: image,
          choices: h.linkUrl ? [{ label: "Open link (leaves VR)", onSelect: () => { onOpenLink?.(h.linkUrl); close(); } }] : [],
          footer: [closeBtn]
        });
        break;

      case "video": {
        const url = h.videoUrl;
        if (!url) { show({ title: "Video", text: h.title || "Video", body: "No video has been added yet.", footer: [closeBtn] }); break; }
        const v = document.createElement("video");
        v.crossOrigin = "anonymous";
        v.playsInline = true;
        v.preload = "auto";
        v.src = url;
        const texture = new THREE.VideoTexture(v);
        texture.colorSpace = THREE.SRGBColorSpace;
        clip = { video: v, texture };
        const render = (aspect) => show({
          title: "Video", text: h.title || "", body: h.text || "",
          media: { texture, aspect },
          footer: [
            { label: v.paused ? "Play" : "Pause", onSelect: () => { if (v.paused) v.play().catch(() => {}); else v.pause(); render(aspect); } },
            { label: "Restart", onSelect: () => { v.currentTime = 0; v.play().catch(() => {}); render(aspect); } },
            closeBtn
          ]
        });
        render(16 / 9);
        v.addEventListener("loadedmetadata", () => { if (clip?.video === v) render(v.videoWidth / v.videoHeight || 16 / 9); }, { once: true });
        v.addEventListener("ended", () => { if (clip?.video === v) render(v.videoWidth / v.videoHeight || 16 / 9); });
        v.play().catch(() => {});
        break;
      }

      case "poll": {
        const options = (h.options || []).map((o) => o.trim()).filter(Boolean);
        show({
          title: "Poll", text: h.question || h.title || "Poll",
          choices: options.map((o) => ({ label: o, onSelect: () => {
            onAnswer({ type: "poll", question: h.question || h.title, answer: o, correct: null });
            show({ title: "Poll", text: "Thanks! Your answer was recorded.", body: `You answered: ${o}`, footer: [closeBtn] });
          } })),
          footer: [closeBtn]
        });
        break;
      }

      case "quiz": {
        const options = (h.options || []).map((o, i) => ({ text: (o || "").trim(), i })).filter((o) => o.text);
        const ask = () => show({
          title: "Quiz", text: h.question || h.title || "Quiz",
          choices: options.map((o) => ({ label: o.text, onSelect: () => {
            const correct = o.i === Number(h.correct);
            onAnswer({ type: "quiz", question: h.question || h.title, answer: o.text, correct });
            const right = options.find((x) => x.i === Number(h.correct))?.text;
            show({
              title: "Quiz",
              text: correct ? "Correct!" : "Not quite.",
              body: [correct ? "" : right ? `The answer is: ${right}` : "", h.explanation || ""].filter(Boolean).join("\n"),
              footer: correct ? [closeBtn] : [{ label: "Try again", onSelect: ask }, closeBtn]
            });
          } })),
          footer: [closeBtn]
        });
        ask();
        break;
      }

      default:
        close();
    }
  });
}
