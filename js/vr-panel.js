// A floating panel for decisions, drawn with canvas textures so it works
// both on a flat screen (mouse) and inside the headset (controller rays).
import * as THREE from "three";

const PX = 640;                 // canvas pixels per metre
const WIDTH = 1.6;              // panel width in metres
const PAD = 0.07;
const FONT = 'system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
const ACCENT = "#4d1979";

function wrap(ctx, text, maxWidth, maxLines = Infinity) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth || !line) line = test;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (ctx.measureText(last + "…").width > maxWidth && last.length) last = last.slice(0, -1);
    kept[maxLines - 1] = last + "…";
    return kept;
  }
  return lines;
}

function canvasPlane(wM, hM) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(wM * PX);
  canvas.height = Math.round(hM * PX);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(wM, hM), material);
  mesh.renderOrder = 10;
  return { mesh, canvas, ctx: canvas.getContext("2d"), texture };
}

class Button {
  constructor(label, wM, style, onSelect) {
    this.onSelect = onSelect;
    this.style = style;           // "choice" | "secondary"
    this.hover = null;
    const font = style === "choice" ? `500 34px ${FONT}` : `500 28px ${FONT}`;
    const measure = document.createElement("canvas").getContext("2d");
    measure.font = font;
    this.lines = wrap(measure, label, wM * PX - 56, style === "choice" ? 2 : 1);
    this.height = style === "choice" ? (this.lines.length > 1 ? 0.2 : 0.14) : 0.1;
    this.font = font;
    Object.assign(this, canvasPlane(wM, this.height));
    this.mesh.userData.button = this;
    this.setHover(false);
  }

  setHover(on) {
    if (this.hover === on) return;
    this.hover = on;
    const { ctx, canvas } = this;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath();
    ctx.roundRect(3, 3, w - 6, h - 6, 18);
    if (this.style === "choice") {
      ctx.fillStyle = on ? ACCENT : "#ffffff";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = on ? ACCENT : "#c9c2d1";
      ctx.stroke();
      ctx.fillStyle = on ? "#ffffff" : "#1a1a1a";
    } else {
      ctx.fillStyle = on ? "#e9e2f0" : "rgba(255,255,255,0.0)";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = on ? ACCENT : "#9a9a9a";
      ctx.stroke();
      ctx.fillStyle = on ? ACCENT : "#333333";
    }
    ctx.font = this.font;
    ctx.textBaseline = "middle";
    ctx.textAlign = this.style === "choice" ? "left" : "center";
    const lineH = this.style === "choice" ? 42 : 34;
    const top = h / 2 - ((this.lines.length - 1) * lineH) / 2;
    this.lines.forEach((line, i) => {
      ctx.fillText(line, this.style === "choice" ? 28 : w / 2, top + i * lineH);
    });
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }
}

export class Panel {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.buttons = [];
    this.background = null;
  }

  get visible() { return this.group.visible; }

  /**
   * @param {object} opts
   * @param {string} opts.title    small heading, e.g. "Decision"
   * @param {string} opts.text     the question or message
   * @param {{label:string,onSelect:Function}[]} opts.choices  large buttons
   * @param {{label:string,onSelect:Function}[]} opts.footer   small buttons in a row
   */
  show({ title = "", text = "", choices = [], footer = [] }, camera) {
    this.clear();
    const innerW = WIDTH - PAD * 2;

    // Measure the text block
    const measure = document.createElement("canvas").getContext("2d");
    measure.font = `600 40px ${FONT}`;
    const textLines = text ? wrap(measure, text, innerW * PX) : [];
    const titleH = title ? 0.07 : 0;
    const textH = textLines.length * (54 / PX);

    const choiceButtons = choices.map((c) => new Button(c.label, innerW, "choice", c.onSelect));
    const footerW = footer.length ? Math.min(0.45, (innerW - 0.04 * (footer.length - 1)) / footer.length) : 0;
    const footerButtons = footer.map((f) => new Button(f.label, footerW, "secondary", f.onSelect));

    const gap = 0.03;
    const choicesH = choiceButtons.reduce((s, b) => s + b.height + gap, 0);
    const footerH = footerButtons.length ? 0.1 + 0.03 : 0;
    const height = PAD + titleH + textH + 0.05 + choicesH + footerH + PAD;

    // Background with title and text
    const bg = canvasPlane(WIDTH, height);
    const { ctx, canvas } = bg;
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, 28);
    ctx.fillStyle = "rgba(246, 244, 248, 0.96)";
    ctx.fill();
    let y = PAD * PX;
    if (title) {
      ctx.font = `700 26px ${FONT}`;
      ctx.fillStyle = ACCENT;
      ctx.textBaseline = "top";
      ctx.fillText(title.toUpperCase(), PAD * PX, y);
      y += titleH * PX;
    }
    ctx.font = `600 40px ${FONT}`;
    ctx.fillStyle = "#1a1a1a";
    ctx.textBaseline = "top";
    for (const line of textLines) { ctx.fillText(line, PAD * PX, y); y += 54; }
    bg.texture.needsUpdate = true;
    bg.mesh.renderOrder = 9;
    this.background = bg;
    this.group.add(bg.mesh);

    // Place buttons (plane origin is its centre; y runs up from panel centre)
    let cursor = height / 2 - PAD - titleH - textH - 0.05;
    for (const b of choiceButtons) {
      b.mesh.position.set(0, cursor - b.height / 2, 0.005);
      cursor -= b.height + gap;
      this.group.add(b.mesh);
    }
    if (footerButtons.length) {
      cursor -= 0.01;
      const rowW = footerButtons.length * footerW + (footerButtons.length - 1) * 0.04;
      let x = -rowW / 2 + footerW / 2;
      for (const b of footerButtons) {
        b.mesh.position.set(x, cursor - 0.05, 0.005);
        x += footerW + 0.04;
        this.group.add(b.mesh);
      }
    }

    this.buttons = [...choiceButtons, ...footerButtons];
    this.group.visible = true;
    if (camera) this.placeInFront(camera);
  }

  placeInFront(camera) {
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3();
    camera.getWorldPosition(pos);
    camera.getWorldDirection(dir);
    dir.y = 0;
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
    dir.normalize();
    this.group.position.copy(pos).addScaledVector(dir, 2.0);
    this.group.position.y = pos.y - 0.15;
    this.group.lookAt(pos.x, this.group.position.y, pos.z);
  }

  /** Returns { button, distance } for the first button the ray hits, or null. */
  hitTest(raycaster) {
    if (!this.visible || !this.buttons.length) return null;
    const hit = raycaster.intersectObjects(this.buttons.map((b) => b.mesh), false)[0];
    return hit ? { button: hit.object.userData.button, distance: hit.distance } : null;
  }

  setHovered(set) {
    for (const b of this.buttons) b.setHover(set.has(b));
  }

  hide() {
    this.clear();
    this.group.visible = false;
  }

  clear() {
    for (const b of this.buttons) b.dispose();
    this.buttons = [];
    if (this.background) {
      this.background.mesh.geometry.dispose();
      this.background.mesh.material.dispose();
      this.background.texture.dispose();
      this.background = null;
    }
    this.group.clear();
  }
}
