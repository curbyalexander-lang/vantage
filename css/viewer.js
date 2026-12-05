import * as THREE from "three";
import { VRButton } from "three/addons/webxr/VRButton.js";
import { db, isConfigured, fmtTime, describeFormat } from "./firebase.js";
import {
  doc, getDoc, getDocs, collection, query, where
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { Panel } from "./vr-panel.js";
import { getParticipant } from "./participant.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const fromJoin = params.get("from") === "join";
// Who is watching (null for instructors previewing). Used for saving responses in a later stage.
const participant = getParticipant();
if (participant) {
  $("participant-label").textContent = `Signed in as ${participant.name}`;
  $("participant-label").hidden = false;
}
const CORS_HELP = "If this is your first upload, check that CORS is set on your Storage bucket (README, step 6).";

function showMessage(msg) {
  const el = $("viewer-message");
  el.textContent = msg;
  el.hidden = false;
}

main();

async function main() {
  if (!isConfigured) return showMessage("Firebase isn't connected yet. Add your config in js/firebase-config.js.");
  const projectId = params.get("project");
  const mediaId = params.get("id");
  try {
    if (projectId) await playScenario(projectId);
    else if (mediaId) await playSingle(mediaId);
    else showMessage("Nothing selected. Go back and choose a project or an item.");
  } catch (e) {
    showMessage(e.message);
  }
}

/* ============================================================
   Single item (viewer.html?id=MEDIA_ID): loops, no decisions
   ============================================================ */

async function playSingle(mediaId) {
  const snap = await getDoc(doc(db, "media", mediaId));
  if (!snap.exists()) return showMessage("This item wasn't found. It may have been deleted.");
  const item = { id: snap.id, ...snap.data() };

  $("media-title").textContent = item.title;
  document.title = `${item.title} · 360 Viewer`;
  $("media-meta").textContent = describeFormat(item);
  if (item.projectId) {
    setBackLink(item.projectId, "← Project");
    getDoc(doc(db, "projects", item.projectId)).then((p) => {
      if (!p.exists()) return;
      setBackLink(item.projectId, `← ${p.data().name}`);
      $("media-meta").textContent = `${p.data().name} · ${describeFormat(item)}`;
    }).catch(() => {});
  }

  const stage = createStage();
  const entry = getEntry(item, { loop: true });
  await entry.ready;
  stage.show(item, entry);
  stage.onEnterVR = () => entry.video?.play().catch(() => {});
  stage.onBackgroundSelect = () => togglePlay(entry.video);
}

/* ============================================================
   Scenario (viewer.html?project=PROJECT_ID): branching clips
   ============================================================ */

async function playScenario(projectId) {
  const pSnap = await getDoc(doc(db, "projects", projectId));
  if (!pSnap.exists()) return showMessage("This project wasn't found. It may have been deleted.");
  const project = pSnap.data();
  const scenario = project.scenario || {};
  setBackLink(projectId, `← ${project.name}`);
  $("media-title").textContent = project.name;
  document.title = `${project.name} · Scenario`;

  const mSnap = await getDocs(query(collection(db, "media"), where("projectId", "==", projectId)));
  const items = new Map(mSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  if (!scenario.start || !items.has(scenario.start)) {
    return showMessage("This project doesn't have a scenario yet. On the project page, choose a start clip in the Scenario section and save.");
  }

  const stage = createStage();
  const history = [];          // decision points visited, for "Go back"
  let current = null;
  let started = false;         // becomes true after the first user gesture

  const validChoices = (id) => {
    const node = scenario.nodes?.[id];
    if (!node || node.type !== "decision") return [];
    return (node.choices || []).filter((c) => c.label && items.has(c.target));
  };

  async function goTo(id, { play = false, atDecision = false } = {}) {
    const item = items.get(id);
    if (!item) return;
    current = id;
    stage.panel.hide();

    const entry = getEntry(item, { loop: false });
    try { await entry.ready; } catch (e) { showMessage(e.message); return; }
    if (current !== id) return;   // another choice was made while loading

    stage.show(item, entry);
    $("media-meta").textContent = item.title;

    // Start buffering every clip this one can lead to, and drop the rest.
    const targets = validChoices(id).map((c) => c.target);
    targets.forEach((t) => getEntry(items.get(t), { loop: false }));
    pruneCache(new Set([id, ...targets, history.at(-1)].filter(Boolean)));

    if (item.kind === "video") {
      const v = entry.video;
      v.onended = () => { if (current === id) showDecision(id); };
      if (atDecision) {
        showLastFrame(v);
        showDecision(id);
      } else {
        v.currentTime = 0;
        if (play || started) v.play().catch(() => {});
      }
    } else {
      showDecision(id);   // photos go straight to their decision
    }
  }

  function showDecision(id) {
    const item = items.get(id);
    const node = scenario.nodes?.[id];
    const choices = validChoices(id);
    const footer = [];
    if (item.kind === "video") {
      footer.push({ label: "Replay", onSelect: () => {
        stage.panel.hide();
        stage.video.currentTime = 0;
        stage.video.play().catch(() => {});
      } });
    }
    if (history.length) {
      footer.push({ label: "Go back", onSelect: () => goTo(history.pop(), { atDecision: true }) });
    }

    if (choices.length) {
      stage.showPanel({
        title: "Decision",
        text: node.prompt || "What do you do?",
        choices: choices.map((c) => ({
          label: c.label,
          onSelect: () => { started = true; history.push(id); goTo(c.target, { play: true }); }
        })),
        footer
      });
    } else {
      footer.push({ label: "Restart", onSelect: () => {
        started = true;
        history.length = 0;
        goTo(scenario.start, { play: true });
      } });
      stage.showPanel({
        title: "End of scenario",
        text: node?.endMessage || "You've reached the end of this path.",
        footer
      });
    }
  }

  stage.onEnterVR = () => {
    started = true;
    if (stage.video && stage.video.paused && !stage.panel.visible) stage.video.play().catch(() => {});
  };
  stage.onBackgroundSelect = () => { started = true; togglePlay(stage.video); };
  stage.onPlayButton = () => { started = true; };

  await goTo(scenario.start);
}

function showLastFrame(video) {
  const seek = () => { video.pause(); video.currentTime = Math.max(0, video.duration - 0.05); };
  if (isFinite(video.duration) && video.duration > 0) seek();
  else video.addEventListener("loadedmetadata", seek, { once: true });
}

function setBackLink(projectId, label) {
  if (fromJoin) {   // students go back to their scenario list, not the instructor pages
    $("back-link").href = "join.html";
    $("back-link").textContent = "← My scenarios";
    return;
  }
  $("back-link").href = `index.html#/project/${encodeURIComponent(projectId)}`;
  $("back-link").textContent = label;
}

/* ============================================================
   Media cache: one texture (and video element) per item
   ============================================================ */

const cache = new Map();   // mediaId -> { texture, video, ready }

function getEntry(item, { loop }) {
  if (cache.has(item.id)) return cache.get(item.id);
  const entry = { texture: null, video: null, ready: null };

  if (item.kind === "video") {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.playsInline = true;
    video.loop = loop;
    video.preload = "auto";
    video.addEventListener("error", () => {
      if (entry.active) showMessage("This video couldn't be played. Use an MP4 (H.264 or H.265). " + CORS_HELP);
    });
    video.src = item.url;
    entry.video = video;
    entry.texture = new THREE.VideoTexture(video);
    entry.texture.colorSpace = THREE.SRGBColorSpace;
    entry.ready = Promise.resolve();
  } else {
    entry.ready = new Promise((resolve, reject) => {
      new THREE.TextureLoader().load(item.url, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        entry.texture = t;
        resolve();
      }, undefined, () => reject(new Error("The image couldn't be loaded. " + CORS_HELP)));
    });
  }
  cache.set(item.id, entry);
  return entry;
}

function pruneCache(keep) {
  for (const [id, e] of cache) {
    if (keep.has(id)) continue;
    if (e.video) { e.video.pause(); e.video.removeAttribute("src"); e.video.load(); }
    e.texture?.dispose();
    cache.delete(id);
  }
}

function togglePlay(video) {
  if (!video) return;
  if (video.paused) video.play().catch(() => {});
  else video.pause();
}

/* ============================================================
   Stage: renderer, sphere, controls, decision panel
   ============================================================ */

function createStage() {
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local");
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 2000);
  camera.rotation.order = "YXZ";
  camera.layers.enable(1);   // flat screen shows the left-eye image of stereo media
  scene.add(camera);

  const sphereGroup = new THREE.Group();
  scene.add(sphereGroup);
  let sphereMaterial = null;

  const panel = new Panel();
  scene.add(panel.group);

  const stage = window.__stage = {   // exposed for debugging in the browser console
    renderer, scene, camera, panel,
    video: null,
    activeEntry: null,
    muted: false,
    onEnterVR: null,
    onBackgroundSelect: null,
    onPlayButton: null,

    show(item, entry) {
      if (stage.activeEntry && stage.activeEntry !== entry) {
        stage.activeEntry.active = false;
        stage.activeEntry.video?.pause();
      }
      entry.active = true;
      stage.activeEntry = entry;
      stage.video = entry.video;
      if (entry.video) entry.video.muted = stage.muted;
      buildSphere(item, entry.texture);
    },

    showPanel(opts) {
      panel.show(opts, camera);
    }
  };

  function buildSphere(item, texture) {
    for (const m of sphereGroup.children) m.geometry.dispose();
    sphereGroup.clear();
    sphereMaterial?.dispose();
    if (renderer.capabilities.getMaxAnisotropy) texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    sphereMaterial = new THREE.MeshBasicMaterial({ map: texture });

    // Oriented so the centre of the image is straight ahead (-Z).
    const is180 = item.projection === "180";
    const phiStart = is180 ? Math.PI : Math.PI / 2;
    const phiLength = is180 ? Math.PI : Math.PI * 2;
    const makeGeometry = () => {
      const g = new THREE.SphereGeometry(500, 96, 48, phiStart, phiLength);
      g.scale(-1, 1, 1);
      return g;
    };

    if (item.stereo === "top-bottom" || item.stereo === "left-right") {
      // In WebXR, three.js renders layer 1 to the left eye and layer 2 to the right.
      const left = new THREE.Mesh(remapUV(makeGeometry(), item.stereo, "left"), sphereMaterial);
      left.layers.set(1);
      const right = new THREE.Mesh(remapUV(makeGeometry(), item.stereo, "right"), sphereMaterial);
      right.layers.set(2);
      sphereGroup.add(left, right);
    } else {
      sphereGroup.add(new THREE.Mesh(makeGeometry(), sphereMaterial));
    }
  }

  /* --- Enter VR --- */
  const vrButton = VRButton.createButton(renderer);
  document.body.append(vrButton);
  vrButton.addEventListener("click", () => {
    if (!renderer.xr.isPresenting) stage.onEnterVR?.();   // same click = permission to play sound
  });
  renderer.xr.addEventListener("sessionstart", () => {
    $("viewer-hint").hidden = true;
    if (panel.visible) setTimeout(() => panel.placeInFront(camera), 300);
  });
  renderer.xr.addEventListener("sessionend", () => { $("viewer-hint").hidden = false; });

  /* --- Controllers: point and pull the trigger --- */
  const raycaster = new THREE.Raycaster();
  const tempMatrix = new THREE.Matrix4();
  const controllers = [0, 1].map((i) => {
    const c = renderer.xr.getController(i);
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]),
      new THREE.LineBasicMaterial({ color: 0xffffff })
    );
    line.scale.z = 5;
    line.visible = false;
    c.add(line);
    c.userData.line = line;
    c.addEventListener("select", () => {
      const hit = panel.hitTest(rayFrom(c));
      if (hit) hit.button.onSelect();
      else if (!panel.visible) stage.onBackgroundSelect?.();
    });
    scene.add(c);
    return c;
  });

  function rayFrom(controller) {
    tempMatrix.identity().extractRotation(controller.matrixWorld);
    raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
    raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tempMatrix);
    return raycaster;
  }

  /* --- Mouse: drag to look, click a choice --- */
  const canvas = renderer.domElement;
  const mouse = new THREE.Vector2();
  let mouseInside = false;
  let lon = 0, lat = 0, dragging = false, moved = 0, px = 0, py = 0;

  const setMouse = (e) => {
    mouse.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    mouseInside = true;
  };
  canvas.addEventListener("pointerdown", (e) => {
    dragging = true; moved = 0; px = e.clientX; py = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    setMouse(e);
    if (!dragging) return;
    const dx = e.clientX - px, dy = e.clientY - py;
    moved += Math.abs(dx) + Math.abs(dy);
    lon += dx * 0.15;
    lat = THREE.MathUtils.clamp(lat + dy * 0.15, -85, 85);
    px = e.clientX; py = e.clientY;
  });
  canvas.addEventListener("pointerup", (e) => {
    dragging = false;
    if (moved < 6) {   // a click, not a drag
      setMouse(e);
      raycaster.setFromCamera(mouse, camera);
      panel.hitTest(raycaster)?.button.onSelect();
    }
  });
  canvas.addEventListener("pointercancel", () => { dragging = false; });
  canvas.addEventListener("pointerleave", () => { mouseInside = false; });
  canvas.addEventListener("wheel", (e) => {
    camera.fov = THREE.MathUtils.clamp(camera.fov + e.deltaY * 0.05, 30, 100);
    camera.updateProjectionMatrix();
  }, { passive: true });

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  /* --- Flat-screen video controls --- */
  setupVideoControls(stage);

  /* --- Frame loop --- */
  const hovered = new Set();
  renderer.setAnimationLoop(() => {
    const xr = renderer.xr.isPresenting;
    if (!xr) {
      camera.rotation.y = THREE.MathUtils.degToRad(lon);
      camera.rotation.x = THREE.MathUtils.degToRad(lat);
    }

    hovered.clear();
    for (const c of controllers) {
      c.userData.line.visible = xr && panel.visible;
      if (!c.userData.line.visible) continue;
      const hit = panel.hitTest(rayFrom(c));
      c.userData.line.scale.z = hit ? hit.distance : 5;
      if (hit) hovered.add(hit.button);
    }
    if (!xr && panel.visible && mouseInside && !dragging) {
      camera.updateMatrixWorld();
      raycaster.setFromCamera(mouse, camera);
      const hit = panel.hitTest(raycaster);
      if (hit) hovered.add(hit.button);
      canvas.style.cursor = hit ? "pointer" : "";
    }
    if (panel.visible) panel.setHovered(hovered);

    renderer.render(scene, camera);
  });

  return stage;
}

// Point each eye's sphere at its half of a stereo frame.
function remapUV(geometry, stereo, eye) {
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    let u = uv.getX(i);
    let v = uv.getY(i);
    if (stereo === "top-bottom") v = eye === "left" ? 0.5 + v * 0.5 : v * 0.5;  // top half = left eye
    else u = eye === "left" ? u * 0.5 : 0.5 + u * 0.5;                         // left half = left eye
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  return geometry;
}

/* Flat-screen controls follow whichever video is on screen. */
function setupVideoControls(stage) {
  const bar = $("video-controls");
  const playBtn = $("play-btn");
  const muteBtn = $("mute-btn");
  const seek = $("seek");
  const label = $("time-label");
  let seeking = false;

  playBtn.addEventListener("click", () => {
    stage.onPlayButton?.();
    stage.panel.hide();
    togglePlay(stage.video);
  });
  muteBtn.addEventListener("click", () => {
    stage.muted = !stage.muted;
    if (stage.video) stage.video.muted = stage.muted;
  });
  seek.addEventListener("input", () => {
    seeking = true;
    const v = stage.video;
    if (v && isFinite(v.duration)) v.currentTime = (Number(seek.value) / 1000) * v.duration;
  });
  seek.addEventListener("change", () => { seeking = false; });

  setInterval(() => {
    const v = stage.video;
    bar.hidden = !v;
    if (!v) return;
    playBtn.textContent = v.paused ? "Play" : "Pause";
    muteBtn.textContent = stage.muted ? "Unmute" : "Mute";
    if (isFinite(v.duration) && v.duration > 0) {
      if (!seeking) seek.value = String((v.currentTime / v.duration) * 1000);
      label.textContent = `${fmtTime(v.currentTime)} / ${fmtTime(v.duration)}`;
    }
  }, 200);
}
