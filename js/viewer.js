import * as THREE from "three";
import { VRButton } from "three/addons/webxr/VRButton.js";
import { db, isConfigured, fmtTime, describeFormat } from "./firebase.js";
import {
  doc, getDoc, getDocs, collection, query, where
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { Panel } from "./vr-panel.js";
import { makeSphereMeshes, faceYaw } from "./sphere.js";
import { createHotspotLayer, openHotspot } from "./hotspots.js";
import { getParticipant } from "./participant.js";
import { createRecorder } from "./recorder.js";
import { normalizeReflection } from "./reflection-config.js";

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
  const ask = normalizeReflection(scenario.reflection);
  setBackLink(projectId, `← ${project.name}`);
  $("media-title").textContent = project.name;
  document.title = `${project.name} · Scenario`;

  const mSnap = await getDocs(query(collection(db, "media"), where("projectId", "==", projectId)));
  const items = new Map(mSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  if (!scenario.start || !items.has(scenario.start)) {
    return showMessage("This project doesn't have a scenario yet. On the project page, choose a start clip in the Scenario section and save.");
  }

  const recorder = createRecorder({ participant, projectId, projectName: project.name });
  if (recorder.preview) {
    $("participant-label").textContent = "Preview: responses aren't saved";
    $("participant-label").hidden = false;
  }

  const stage = createStage();
  stage.onHotspotOpen = (h) => recorder.event("hotspot", { node: current, hotspot: h.id, type: h.type });
  stage.onHotspotAnswer = (a) => recorder.hotspot({
    nodeId: current, nodeTitle: items.get(current)?.title || "",
    hotspotId: a.hotspotId, type: a.type, question: a.question || "", answer: a.answer, correct: a.correct
  });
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
    } else if (!atDecision && (item.hotspots || []).some((h) => h.type !== "label")) {
      // Give students time to explore the photo's hotspots before deciding.
      stage.showPanel({
        title: item.title,
        text: "Look around and explore. Select Continue when you're ready.",
        choices: [{ label: "Continue", onSelect: () => showDecision(id) }]
      });
      stage.panel.group.position.y -= 0.55;   // keep it low so the photo stays visible
    } else {
      showDecision(id);   // photos go straight to their decision
    }
  }

  function navFooter(id, { restart = false } = {}) {
    const footer = [];
    if (items.get(id).kind === "video") {
      footer.push({ label: "Replay", onSelect: () => {
        recorder.event("replay", { node: id });
        stage.panel.hide();
        stage.video.currentTime = 0;
        stage.video.play().catch(() => {});
      } });
    }
    if (history.length) {
      footer.push({ label: "Go back", onSelect: () => {
        const prev = history.pop();
        recorder.event("back", { from: id, to: prev });
        goTo(prev, { atDecision: true });
      } });
    }
    if (restart) {
      footer.push({ label: "Restart", onSelect: () => {
        started = true;
        history.length = 0;
        recorder.event("restart");
        goTo(scenario.start, { play: true });
      } });
    }
    return footer;
  }

  function showDecision(id) {
    const node = scenario.nodes?.[id];
    const choices = validChoices(id);
    if (choices.length) {
      stage.showPanel({
        title: "Decision",
        text: node.prompt || "What do you do?",
        choices: choices.map((c) => ({
          label: c.label,
          onSelect: () => choose(id, node, c)
        })),
        footer: navFooter(id)
      });
    } else {
      showEnding(id, node);
    }
  }

  async function choose(id, node, choice) {
    started = true;
    history.push(id);
    recorder.decision({
      nodeId: id,
      nodeTitle: items.get(id).title,
      prompt: node.prompt || "",
      choice: choice.label,
      target: choice.target,
      targetTitle: items.get(choice.target)?.title || ""
    });

    if (ask.confidence.on) {
      const value = await askRating(stage, {
        title: "Your choice",
        text: `You chose: "${choice.label}"\n${ask.confidence.question}`,
        caption: ["Not at all", "Very"]
      });
      if (value != null) recorder.updateDecision({ confidence: value });
    }
    const options = ask.influence.options.map((o) => o.trim()).filter(Boolean);
    if (ask.influence.on && options.length) {
      const value = await askOptions(stage, { title: "Your choice", text: ask.influence.question, options });
      if (value != null) recorder.updateDecision({ influence: value });
    }
    if (ask.afterChoice.on) {
      const text = await askWritten(stage, { title: "Reflect", prompt: ask.afterChoice.prompt, doneLabel: "Done: save and continue" });
      if (text) recorder.updateDecision({ reflection: text });
    }
    goTo(choice.target, { play: true });
  }

  async function showEnding(id, node) {
    const message = node?.endMessage || "You've reached the end of this path.";
    recorder.ending({ nodeId: id, title: items.get(id).title, message });
    if (ask.atEnding.on) {
      const text = await askWritten(stage, {
        title: "End of scenario",
        prompt: `${message}\n${ask.atEnding.prompt}`,
        doneLabel: "Done: save my reflection"
      });
      if (current !== id) return;   // they left this ending while writing
      if (text) recorder.updateEnding({ reflection: text });
    }
    stage.showPanel({
      title: "End of scenario",
      text: recorder.preview
        ? `${message}\n(Preview: responses aren't saved.)`
        : `${message}\nYour responses are saved. You can write a longer reflection on a laptop later.`,
      choices: [{ label: "Finish", onSelect: finish }],
      footer: navFooter(id, { restart: true })
    });
  }

  async function finish() {
    stage.panel.hide();
    await recorder.flush();
    const session = stage.renderer.xr.getSession();
    if (session) await session.end().catch(() => {});
    location.href = fromJoin || participant ? "join.html" : `index.html#/project/${encodeURIComponent(projectId)}`;
  }

  stage.onEnterVR = () => {
    started = true;
    if (stage.video && stage.video.paused && !stage.panel.visible) stage.video.play().catch(() => {});
  };
  stage.onBackgroundSelect = () => { started = true; togglePlay(stage.video); };
  stage.onPlayButton = () => { started = true; };

  await goTo(scenario.start);

  // Title screen before the first clip plays.
  const intro = scenario.intro;
  if (intro?.on && (intro.title || intro.text || intro.imageUrl)) {
    let media = null;
    if (intro.imageUrl) {
      media = await new Promise((resolve) => new THREE.TextureLoader().load(intro.imageUrl, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        resolve({ texture: t, aspect: t.image.width / t.image.height });
      }, undefined, () => resolve(null)));
    }
    stage.showPanel({
      title: project.name,
      text: intro.title || "",
      body: intro.text || "",
      media,
      choices: [{ label: "Begin", onSelect: () => {
        stage.panel.hide();
        recorder.event("begin");
        started = true;
        const item = items.get(current);
        if (item?.kind === "video") stage.video?.play().catch(() => {});
        else showDecisionOrExplore();
      } }]
    });
  }

  function showDecisionOrExplore() {
    // A photo start clip: re-run its arrival so hotspots get their Continue step.
    goTo(current);
  }
}

/* ============================================================
   Reflection steps (each resolves with the answer, or null if skipped)
   ============================================================ */

function askRating(stage, { title, text, caption }) {
  return new Promise((resolve) => {
    stage.showPanel({
      title, text,
      row: [1, 2, 3, 4, 5].map((n) => ({ label: String(n), onSelect: () => resolve(n) })),
      rowCaption: caption,
      footer: [{ label: "Skip", onSelect: () => resolve(null) }]
    });
  });
}

function askOptions(stage, { title, text, options }) {
  return new Promise((resolve) => {
    stage.showPanel({
      title, text,
      choices: options.map((o) => ({ label: o, onSelect: () => resolve(o) })),
      footer: [{ label: "Skip", onSelect: () => resolve(null) }]
    });
  });
}

// Short written answer using the Quest system keyboard (which has a dictation mic).
function askWritten(stage, { title, prompt, doneLabel }) {
  return new Promise((resolve) => {
    let saved = "";        // text from earlier keyboard sessions
    let live = "";         // text in the current keyboard session
    const joined = () => [saved, live].map((s) => s.trim()).filter(Boolean).join(" ");
    const canType = stage.canType();

    const render = (place) => {
      const text = joined();
      const choices = [];
      if (canType) choices.push({ label: text ? "Add more" : "Write", onSelect: openKeyboard });
      if (text) choices.push({ label: doneLabel, onSelect: () => { stage.keyboard.close(); resolve(joined()); } });
      stage.showPanel({
        title,
        text: prompt,
        box: {
          text,
          placeholder: canType
            ? "Select Write, then type, or tap the microphone on the keyboard to speak."
            : "Typing isn't available here. Select Skip to continue."
        },
        choices,
        footer: [{ label: "Skip", onSelect: () => { stage.keyboard.close(); resolve(null); } }]
      }, place);
    };

    const openKeyboard = () => {
      stage.keyboard.open({
        onInput: (value) => { live = value; render(false); },
        onClose: (value) => { live = ""; saved = [saved, value].map((s) => s.trim()).filter(Boolean).join(" "); render(false); }
      });
    };

    render(true);
  });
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

  // Everything that belongs to the 360 media turns together (for the starting view).
  const contentGroup = new THREE.Group();
  scene.add(contentGroup);
  const sphereGroup = new THREE.Group();
  contentGroup.add(sphereGroup);
  let sphereMaterial = null;
  const hotspots = createHotspotLayer();
  contentGroup.add(hotspots.group);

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
    panelOpts: null,
    hotspots,
    // Called with (type-specific answer) when a poll or quiz is answered; set by the player.
    onHotspotAnswer: null,
    onHotspotOpen: null,

    show(item, entry) {
      if (stage.activeEntry && stage.activeEntry !== entry) {
        stage.activeEntry.active = false;
        stage.activeEntry.video?.pause();
      }
      entry.active = true;
      stage.activeEntry = entry;
      stage.video = entry.video;
      if (entry.video) entry.video.muted = stage.muted;
      stage.item = item;
      buildSphere(item, entry.texture);
      hotspots.setHotspots(item.hotspots || []);
      // Starting view: turn the media so its focal point is in front of the viewer.
      const view = item.view || { yaw: 0, pitch: 0 };
      if (!renderer.xr.isPresenting) { lat = view.pitch || 0; camera.rotation.x = THREE.MathUtils.degToRad(lat); camera.updateMatrixWorld(); }
      faceYaw(contentGroup, view.yaw || 0, camera);
    },

    openHotspot(h) {
      stage.onHotspotOpen?.(h);
      return openHotspot(stage, h, {
        onAnswer: (a) => stage.onHotspotAnswer?.({ ...a, hotspotId: h.id, title: h.title }),
        onOpenLink: async (url) => {
          const session = renderer.xr.getSession();
          if (session) await session.end().catch(() => {});
          window.open(url, "_blank", "noopener");
        }
      });
    },

    // place = true: put the panel in front of the viewer; false: update it where it is
    showPanel(opts, place = true) {
      stage.panelOpts = opts;
      panel.show(opts, place ? camera : null);
    },

    // Can participants type here? (Quest Browser shows its system keyboard in VR.)
    canType() {
      const session = renderer.xr.getSession();
      return !session || session.isSystemKeyboardSupported === true;
    },

    keyboard: createKeyboard(renderer)
  };

  function buildSphere(item, texture) {
    for (const m of sphereGroup.children) m.geometry.dispose();
    sphereGroup.clear();
    sphereMaterial?.dispose();
    if (renderer.capabilities.getMaxAnisotropy) texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    sphereMaterial = new THREE.MeshBasicMaterial({ map: texture });
    sphereGroup.add(...makeSphereMeshes(item, sphereMaterial));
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
      const ray = rayFrom(c);
      const hit = panel.hitTest(ray);
      if (hit) { hit.button.onSelect(); return; }
      const spot = hotspots.hitTest(ray);
      if (spot) { stage.openHotspot(spot.hotspot); return; }
      if (!panel.visible) stage.onBackgroundSelect?.();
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
      const hit = panel.hitTest(raycaster);
      if (hit) { hit.button.onSelect(); return; }
      const spot = hotspots.hitTest(raycaster);
      if (spot) stage.openHotspot(spot.hotspot);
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

    hotspots.update(camera, stage.video ? stage.video.currentTime : null);

    hovered.clear();
    let hoverSpot = null;
    const pointable = panel.visible || hotspots.anyClickable();
    for (const c of controllers) {
      c.userData.line.visible = xr && pointable;
      if (!c.userData.line.visible) continue;
      const ray = rayFrom(c);
      const hit = panel.hitTest(ray);
      const spot = hit ? null : hotspots.hitTest(ray);
      c.userData.line.scale.z = hit ? hit.distance : spot ? spot.distance : 5;
      if (hit) hovered.add(hit.button);
      if (spot) hoverSpot = spot.hotspot.id;
    }
    if (!xr && pointable && mouseInside && !dragging) {
      camera.updateMatrixWorld();
      raycaster.setFromCamera(mouse, camera);
      const hit = panel.hitTest(raycaster);
      const spot = hit ? null : hotspots.hitTest(raycaster);
      if (hit) hovered.add(hit.button);
      if (spot) hoverSpot = spot.hotspot.id;
      canvas.style.cursor = hit || spot ? "pointer" : "";
    }
    if (panel.visible) panel.setHovered(hovered);
    hotspots.setHover(hoverSpot);

    renderer.render(scene, camera);
  });

  return stage;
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

/* Text entry. In the headset, focusing a text field opens the Quest system keyboard
   on top of the VR scene (Quest Browser 26.1+). On a laptop, the field appears at
   the bottom of the screen. Either way, the panel shows what's been typed. */
function createKeyboard(renderer) {
  const field = document.createElement("textarea");
  field.className = "text-entry";
  field.setAttribute("aria-label", "Your reflection");
  field.placeholder = "Type your reflection, then select Done on the panel.";
  field.maxLength = 2000;
  document.body.append(field);
  let handlers = null;

  field.addEventListener("input", () => handlers?.onInput(field.value));
  field.addEventListener("blur", () => {
    if (!handlers) return;
    const h = handlers;
    handlers = null;
    const value = field.value;
    field.value = "";
    field.classList.remove("visible");
    h.onClose(value);
  });

  return {
    open(h) {
      handlers = h;
      field.value = "";   // each keyboard session starts empty; earlier text is kept by the caller
      field.classList.toggle("visible", !renderer.xr.isPresenting);
      field.focus();
    },
    close() {
      if (document.activeElement === field) field.blur();
    }
  };
}
