// A floating panel for decisions and reflections, drawn with canvas textures so it
// works both on a flat screen (mouse) and inside the headset (controller rays).
import * as THREE from "three";

const PX = 640;                 // canvas pixels per metre
const WIDTH = 1.6;              // panel width in metres
const PAD = 0.07;
const FONT = 'system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
const ACCENT = "#4d1979";
const TEXT_LINE = 54;           // px
const BOX_LINE = 44;            // px
const BOX_MAX_LINES = 6;
const BODY_LINE = 44;           // px
const BODY_MAX_LINES = 12;
const MEDIA_MAX_H = 0.75;       // metres

function wrap(ctx, text, maxWidth, maxLines = Infinity) {
  const lines = [];
  for (const para of String(text).split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(""); continue; }
    let line = "";
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth || !line) line = test;
      else { lines.push(line); line = word; }
    }
    if (line) lines.push(line);
  }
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

const STYLES = {
  choice:    { font: `500 34px ${FONT}`, lineH: 42, align: "left",   maxLines: 2, height: (n) => (n > 1 ? 0.2 : 0.14) },
  key:       { font: `600 44px ${FONT}`, lineH: 48, align: "center", maxLines: 1, height: () => 0.15 },
  secondary: { font: `500 28px ${FONT}`, lineH: 34, align: "center", maxLines: 1, height: () => 0.1 }
};

class Button {
  constructor(label, wM, style, onSelect) {
    this.onSelect = onSelect;
    this.style = style;
    this.hover = null;
    const s = STYLES[style];
    const measure = document.createElement("canvas").getContext("2d");
    measure.font = s.font;
    this.lines = wrap(measure, label, wM * PX - 56, s.maxLines);
    this.height = s.height(this.lines.length);
    Object.assign(this, canvasPlane(wM, this.height));
    this.mesh.userData.button = this;
    this.setHover(false);
  }

  setHover(on) {
    if (this.hover === on) return;
    this.hover = on;
    const s = STYLES[this.style];
    const { ctx, canvas } = this;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath();
    ctx.roundRect(3, 3, w - 6, h - 6, 18);
    ctx.lineWidth = 3;
    if (this.style === "secondary") {
      ctx.fillStyle = on ? "#e9e2f0" : "rgba(255,255,255,0)";
      ctx.fill();
      ctx.strokeStyle = on ? ACCENT : "#9a9a9a";
      ctx.stroke();
      ctx.fillStyle = on ? ACCENT : "#333333";
    } else {
      ctx.fillStyle = on ? ACCENT : "#ffffff";
      ctx.fill();
      ctx.strokeStyle = on ? ACCENT : "#c9c2d1";
      ctx.stroke();
      ctx.fillStyle = on ? "#ffffff" : "#1a1a1a";
    }
    ctx.font = s.font;
    ctx.textBaseline = "middle";
    ctx.textAlign = s.align;
    const top = h / 2 - ((this.lines.length - 1) * s.lineH) / 2;
    const x = s.align === "left" ? 28 : w / 2;
    this.lines.forEach((line, i) => ctx.fillText(line, x, top + i * s.lineH));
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
    this.media = null;
  }

  get visible() { return this.group.visible; }

  /**
   * @param {object} opts
   * @param {string} [opts.title]      small heading, e.g. "Decision"
   * @param {string} [opts.text]       question or message ("\n" starts a new paragraph)
   * @param {string} [opts.body]       longer, smaller text under the question
   * @param {{texture:THREE.Texture, aspect:number}} [opts.media]  an image or video shown in the panel
   * @param {{text:string, placeholder:string}} [opts.box]  read-back area for typed text
   * @param {{label,onSelect}[]} [opts.row]        equal buttons in one row (e.g. 1–5)
   * @param {[string,string]} [opts.rowCaption]    small labels under the row's ends
   * @param {{label,onSelect}[]} [opts.choices]    large stacked buttons
   * @param {{label,onSelect}[]} [opts.footer]     small buttons in a row
   * @param {THREE.Camera|null} camera  pass a camera to place the panel in front of it;
   *                                     pass null to keep the panel where it is
   */
  show(opts, camera) {
    const { title = "", text = "", body = "", media = null, box = null, row = [], rowCaption = null, choices = [], footer = [] } = opts;
    this.clear();
    const innerW = WIDTH - PAD * 2;
    const measure = document.createElement("canvas").getContext("2d");

    measure.font = `600 40px ${FONT}`;
    const textLines = text ? wrap(measure, text, innerW * PX) : [];

    measure.font = `400 32px ${FONT}`;
    const bodyLines = body ? wrap(measure, body, innerW * PX, BODY_MAX_LINES) : [];

    let boxLines = [];
    let boxIsPlaceholder = false;
    if (box) {
      measure.font = `400 32px ${FONT}`;
      const content = (box.text || "").trim();
      boxIsPlaceholder = !content;
      boxLines = wrap(measure, content || box.placeholder || "", innerW * PX - 48);
      if (boxLines.length > BOX_MAX_LINES) boxLines = ["…", ...boxLines.slice(-(BOX_MAX_LINES - 1))];
      while (boxLines.length < 2) boxLines.push("");
    }

    const rowButtons = row.map((r) => new Button(r.label, (innerW - 0.03 * (row.length - 1)) / row.length, "key", r.onSelect));
    const choiceButtons = choices.map((c) => new Button(c.label, innerW, "choice", c.onSelect));
    const footerW = footer.length ? Math.min(0.45, (innerW - 0.04 * (footer.length - 1)) / footer.length) : 0;
    const footerButtons = footer.map((f) => new Button(f.label, footerW, "secondary", f.onSelect));

    // Layout (metres, measured down from the top edge)
    const gap = 0.03;
    const titleH = title ? 0.07 : 0;
    const textH = (textLines.length * TEXT_LINE) / PX;
    const bodyH = (bodyLines.length * BODY_LINE) / PX;
    let mediaH = 0, mediaW = 0;
    if (media?.texture) {
      const aspect = media.aspect || 16 / 9;
      mediaH = Math.min(MEDIA_MAX_H, innerW / aspect);
      mediaW = mediaH * aspect;
    }
    const boxH = box ? (boxLines.length * BOX_LINE + 48) / PX : 0;
    const rowH = rowButtons.length ? 0.15 + (rowCaption ? 0.06 : 0) : 0;
    const choicesH = choiceButtons.reduce((s, b) => s + b.height + gap, 0);
    const footerH = footerButtons.length ? 0.1 + 0.02 : 0;

    let y = PAD;
    const titleY = y;            y += titleH;
    const textY = y;             y += textH;
    const bodyY = bodyLines.length ? (y += 0.02) : y;  y += bodyH;
    const mediaY = mediaH ? (y += 0.04) : y;           y += mediaH;
    const boxY = box ? (y += 0.04) : y;      y += boxH;
    const rowY = rowButtons.length ? (y += 0.05) : y;  y += rowH;
    const choicesY = choiceButtons.length ? (y += 0.05) : y;  y += choicesH;
    const footerY = footerButtons.length ? (y += 0.02) : y;   y += footerH;
    const height = y + PAD;

    // Background: title, text, read-back box, row caption
    const bg = canvasPlane(WIDTH, height);
    const { ctx, canvas } = bg;
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, 28);
    ctx.fillStyle = "rgba(246, 244, 248, 0.97)";
    ctx.fill();
    ctx.textBaseline = "top";
    const left = PAD * PX;
    if (title) {
      ctx.font = `700 26px ${FONT}`;
      ctx.fillStyle = ACCENT;
      ctx.fillText(title.toUpperCase(), left, titleY * PX);
    }
    ctx.font = `600 40px ${FONT}`;
    ctx.fillStyle = "#1a1a1a";
    textLines.forEach((line, i) => ctx.fillText(line, left, textY * PX + i * TEXT_LINE));
    if (bodyLines.length) {
      ctx.font = `400 32px ${FONT}`;
      ctx.fillStyle = "#2a2a2a";
      bodyLines.forEach((line, i) => ctx.fillText(line, left, bodyY * PX + i * BODY_LINE));
    }
    if (box) {
      ctx.beginPath();
      ctx.roundRect(left, boxY * PX, innerW * PX, boxH * PX, 16);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#cfc8d6";
      ctx.stroke();
      ctx.font = `${boxIsPlaceholder ? "italic 400" : "400"} 32px ${FONT}`;
      ctx.fillStyle = boxIsPlaceholder ? "#8a8a8a" : "#1a1a1a";
      boxLines.forEach((line, i) => ctx.fillText(line, left + 24, boxY * PX + 24 + i * BOX_LINE));
    }
    if (rowCaption) {
      ctx.font = `400 26px ${FONT}`;
      ctx.fillStyle = "#555555";
      const capY = (rowY + 0.15 + 0.015) * PX;
      ctx.textAlign = "left";
      ctx.fillText(rowCaption[0], left, capY);
      ctx.textAlign = "right";
      ctx.fillText(rowCaption[1], left + innerW * PX, capY);
      ctx.textAlign = "left";
    }
    bg.texture.needsUpdate = true;
    bg.mesh.renderOrder = 9;
    this.background = bg;
    this.group.add(bg.mesh);

    // Buttons. Plane origins are centres; convert "down from top" to "up from panel centre".
    const toY = (top, h) => height / 2 - top - h / 2;
    if (mediaH) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(mediaW, mediaH),
        new THREE.MeshBasicMaterial({ map: media.texture, transparent: true, depthTest: false, depthWrite: false })
      );
      m.renderOrder = 10;
      m.position.set(0, toY(mediaY, mediaH), 0.004);
      this.media = m;
      this.group.add(m);
    }
    let x = -innerW / 2;
    for (const b of rowButtons) {
      const w = (innerW - 0.03 * (rowButtons.length - 1)) / rowButtons.length;
      b.mesh.position.set(x + w / 2, toY(rowY, b.height), 0.005);
      x += w + 0.03;
      this.group.add(b.mesh);
    }
    let cy = choicesY;
    for (const b of choiceButtons) {
      b.mesh.position.set(0, toY(cy, b.height), 0.005);
      cy += b.height + gap;
      this.group.add(b.mesh);
    }
    if (footerButtons.length) {
      const rowW = footerButtons.length * footerW + (footerButtons.length - 1) * 0.04;
      let fx = -rowW / 2 + footerW / 2;
      for (const b of footerButtons) {
        b.mesh.position.set(fx, toY(footerY, b.height), 0.005);
        fx += footerW + 0.04;
        this.group.add(b.mesh);
      }
    }

    this.buttons = [...rowButtons, ...choiceButtons, ...footerButtons];
    const wasVisible = this.group.visible;
    this.group.visible = true;
    if (camera || !wasVisible) this.placeInFront(camera);
  }

  placeInFront(camera) {
    if (!camera) return;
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
    this.group.updateMatrixWorld(true);   // the panel may have been rebuilt since the last frame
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
    if (this.media) {   // the texture belongs to the caller
      this.media.geometry.dispose();
      this.media.material.dispose();
      this.media = null;
    }
    if (this.background) {
      this.background.mesh.geometry.dispose();
      this.background.mesh.material.dispose();
      this.background.texture.dispose();
      this.background = null;
    }
    this.group.clear();
  }
}
