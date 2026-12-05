// The 360° sphere, plus helpers for directions inside it.
// Convention: yaw 0 = centre of the image, positive yaw = to the right;
// pitch 0 = horizon, positive pitch = up. Both in degrees.
import * as THREE from "three";

export const SPHERE_RADIUS = 500;

export function makeSphereMeshes(item, material) {
  // Oriented so the centre of the image is straight ahead (-Z).
  const is180 = item.projection === "180";
  const phiStart = is180 ? Math.PI : Math.PI / 2;
  const phiLength = is180 ? Math.PI : Math.PI * 2;
  const makeGeometry = () => {
    const g = new THREE.SphereGeometry(SPHERE_RADIUS, 96, 48, phiStart, phiLength);
    g.scale(-1, 1, 1);   // view from inside
    return g;
  };

  if (item.stereo === "top-bottom" || item.stereo === "left-right") {
    // In WebXR, three.js renders layer 1 to the left eye and layer 2 to the right.
    const left = new THREE.Mesh(remapUV(makeGeometry(), item.stereo, "left"), material);
    left.layers.set(1);
    const right = new THREE.Mesh(remapUV(makeGeometry(), item.stereo, "right"), material);
    right.layers.set(2);
    return [left, right];
  }
  return [new THREE.Mesh(makeGeometry(), material)];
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

export function yawPitchToVector(yaw, pitch, radius = 1, target = new THREE.Vector3()) {
  const y = THREE.MathUtils.degToRad(yaw);
  const p = THREE.MathUtils.degToRad(pitch);
  return target.set(Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)).multiplyScalar(radius);
}

export function vectorToYawPitch(v) {
  const yaw = THREE.MathUtils.radToDeg(Math.atan2(v.x, -v.z));
  const pitch = THREE.MathUtils.radToDeg(Math.atan2(v.y, Math.hypot(v.x, v.z)));
  return { yaw: Math.round(yaw * 10) / 10, pitch: Math.round(pitch * 10) / 10 };
}

// Which way (world yaw, degrees) is this camera facing?
export function cameraYaw(camera) {
  const d = new THREE.Vector3();
  camera.getWorldDirection(d);
  return THREE.MathUtils.radToDeg(Math.atan2(d.x, -d.z));
}

// Turn the content group so that `yaw` (in the media) sits in front of the camera.
export function faceYaw(group, yaw, camera) {
  group.rotation.y = THREE.MathUtils.degToRad(yaw - cameraYaw(camera));
}
