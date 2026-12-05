import * as THREE from "three";
import { VRButton } from "three/addons/webxr/VRButton.js";
import { db, isConfigured, fmtTime, describeFormat } from "./firebase.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const $ = (id) => document.getElementById(id);

function showMessage(msg) {
  const el = $("viewer-message");
  el.textContent = msg;
  el.hidden = false;
}

const CORS_HELP = "If this is your first upload, check that CORS is set on your Storage bucket (README, step 6).";

main();

async function main() {
  const id = new URLSearchParams(location.search).get("id");
  if (!isConfigured) return showMessage("Firebase isn't connected yet. Add your config in js/firebase-config.js.");
  if (!id) return showMessage("No media selected. Go back to the library and choose an item.");

  let item;
  try {
    const snap = await getDoc(doc(db, "media", id));
    if (!snap.exists()) return showMessage("This item wasn't found. It may have been deleted.");
    item = snap.data();
  } catch (e) {
    return showMessage("Couldn't load this item: " + e.message);
  }

  $("media-title").textContent = item.title;
  document.title = `${item.title} · 360 Viewer`;
  $("media-meta").textContent = describeFormat(item);

  // Point the back button at this item's project and show the project name.
  if (item.projectId) {
    $("back-link").href = `index.html#/project/${encodeURIComponent(item.projectId)}`;
    $("back-link").textContent = "← Project";
    getDoc(doc(db, "projects", item.projectId)).then((p) => {
      if (p.exists()) {
        $("back-link").textContent = `← ${p.data().name}`;
        $("media-meta").textContent = `${p.data().name} · ${describeFormat(item)}`;
      }
    }).catch(() => {});
  }

  try {
    const { texture, video } = await loadTexture(item);
    setupScene(item, texture, video);
  } catch (e) {
    showMessage(e.message);
  }
}

/* ---------- Media ---------- */

function loadTexture(item) {
  if (item.kind === "video") {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.playsInline = true;
    video.loop = true;
    video.preload = "auto";
    video.addEventListener("error", () => {
      showMessage("This video couldn't be played. Use an MP4 (H.264 or H.265). " + CORS_HELP);
    });
    video.src = item.url;
    const texture = new THREE.VideoTexture(video);
    texture.colorSpace = THREE.SRGBColorSpace;
    return Promise.resolve({ texture, video });
  }

  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(
      item.url,
      (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        resolve({ texture, video: null });
      },
      undefined,
      () => reject(new Error("The image couldn't be loaded. " + CORS_HELP))
    );
  });
}

/* ---------- Scene ---------- */

function setupScene(item, texture, video) {
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local");
  document.body.prepend(renderer.domElement);

  if (renderer.capabilities.anisotropy) {
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 2000);
  camera.rotation.order = "YXZ";
  camera.layers.enable(1); // on a flat screen, show the left-eye image of stereo media

  // Sphere oriented so the centre of the image is straight ahead (-Z).
  const is180 = item.projection === "180";
  const phiStart = is180 ? Math.PI : Math.PI / 2;
  const phiLength = is180 ? Math.PI : Math.PI * 2;
  const makeGeometry = () => {
    const g = new THREE.SphereGeometry(500, 96, 48, phiStart, phiLength);
    g.scale(-1, 1, 1); // view from inside
    return g;
  };
  const material = new THREE.MeshBasicMaterial({ map: texture });

  if (item.stereo === "top-bottom" || item.stereo === "left-right") {
    // three.js renders layer 1 to the left eye and layer 2 to the right eye in WebXR.
    const left = new THREE.Mesh(remapUV(makeGeometry(), item.stereo, "left"), material);
    left.layers.set(1);
    const right = new THREE.Mesh(remapUV(makeGeometry(), item.stereo, "right"), material);
    right.layers.set(2);
    scene.add(left, right);
  } else {
    scene.add(new THREE.Mesh(makeGeometry(), material));
  }

  /* VR button */
  const vrButton = VRButton.createButton(renderer);
  document.body.append(vrButton);
  if (video) {
    // Start playback inside the same click that enters VR (browsers require a user gesture).
    vrButton.addEventListener("click", () => {
      if (!renderer.xr.isPresenting) video.play().catch(() => {});
    });
  }
  renderer.xr.addEventListener("sessionstart", () => { $("viewer-hint").hidden = true; });
  renderer.xr.addEventListener("sessionend", () => { $("viewer-hint").hidden = false; video?.pause(); });

  /* Video controls */
  if (video) {
    setupVideoControls(video);
    // In the headset, either controller's trigger toggles play/pause.
    for (const i of [0, 1]) {
      const controller = renderer.xr.getController(i);
      controller.addEventListener("select", () => togglePlay(video));
      scene.add(controller);
    }
  }

  /* Flat-screen look controls */
  let lon = 0, lat = 0, dragging = false, px = 0, py = 0;
  const canvas = renderer.domElement;
  canvas.addEventListener("pointerdown", (e) => {
    dragging = true; px = e.clientX; py = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    lon += (e.clientX - px) * 0.15;
    lat = THREE.MathUtils.clamp(lat + (e.clientY - py) * 0.15, -85, 85);
    px = e.clientX; py = e.clientY;
  });
  const stopDrag = () => { dragging = false; };
  canvas.addEventListener("pointerup", stopDrag);
  canvas.addEventListener("pointercancel", stopDrag);
  canvas.addEventListener("wheel", (e) => {
    camera.fov = THREE.MathUtils.clamp(camera.fov + e.deltaY * 0.05, 30, 100);
    camera.updateProjectionMatrix();
  }, { passive: true });

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  renderer.setAnimationLoop(() => {
    if (!renderer.xr.isPresenting) {
      camera.rotation.y = THREE.MathUtils.degToRad(lon);
      camera.rotation.x = THREE.MathUtils.degToRad(lat);
    }
    renderer.render(scene, camera);
  });
}

// Point each eye's sphere at its half of a stereo frame.
function remapUV(geometry, stereo, eye) {
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    let u = uv.getX(i);
    let v = uv.getY(i);
    if (stereo === "top-bottom") v = eye === "left" ? 0.5 + v * 0.5 : v * 0.5; // top half = left eye
    else u = eye === "left" ? u * 0.5 : 0.5 + u * 0.5;                        // left half = left eye
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  return geometry;
}

/* ---------- Video controls (flat screen) ---------- */

function togglePlay(video) {
  if (video.paused) video.play().catch(() => {});
  else video.pause();
}

function setupVideoControls(video) {
  $("video-controls").hidden = false;
  const playBtn = $("play-btn");
  const muteBtn = $("mute-btn");
  const seek = $("seek");
  const label = $("time-label");
  let seeking = false;

  playBtn.addEventListener("click", () => togglePlay(video));
  video.addEventListener("play", () => { playBtn.textContent = "Pause"; });
  video.addEventListener("pause", () => { playBtn.textContent = "Play"; });

  muteBtn.addEventListener("click", () => {
    video.muted = !video.muted;
    muteBtn.textContent = video.muted ? "Unmute" : "Mute";
  });

  const update = () => {
    if (!isFinite(video.duration)) return;
    if (!seeking) seek.value = String((video.currentTime / video.duration) * 1000);
    label.textContent = `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}`;
  };
  video.addEventListener("timeupdate", update);
  video.addEventListener("loadedmetadata", update);

  seek.addEventListener("input", () => {
    seeking = true;
    if (isFinite(video.duration)) video.currentTime = (Number(seek.value) / 1000) * video.duration;
  });
  seek.addEventListener("change", () => { seeking = false; });
}
