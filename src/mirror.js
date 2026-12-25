import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

const MW = 248, MH = 216;
// inner glass rectangle in logical 248x216 mirror canvas coordinates (mirror bezel occupies y=0..102; hanging tree uses y=92..216)
const GX0 = 13, GY0 = 23, GW = 222, GH = 62;
const TREE_PX = 124, TREE_PY = 99, TREE_STR = 17, TREE_W = 58, TREE_H = 84;

function rrect(g, x, y, w, h, r) {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, r);
  else {
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r); g.closePath();
  }
}

function makeFrostedSpike(rad, h) {
  const geo = new THREE.ConeGeometry(rad, h, 4);
  geo.translate(0, h * 0.5, 0);
  const pos = geo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const base = new THREE.Color(0x2b1f16);
  const tip = new THREE.Color(0xdcc27e);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = clamp((pos.getY(i) / h - 0.35) / 0.65, 0, 1);
    c.lerpColors(base, tip, t * t);
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return geo;
}

export function createMirror(mirrorEl, skyU) {
  const ctx = mirrorEl.getContext('2d');
  const mScene = new THREE.Scene();
  const mCam = new THREE.PerspectiveCamera(32, GW / GH, 0.1, 30);
  mCam.position.set(0, 0.24, 5.35);
  mCam.lookAt(0, 0.08, 0);

  // lighting synced to time-of-day + warm 1975 dash glow at night + green blinker reflection
  const hemi = new THREE.HemisphereLight(0xfff0dc, 0x4a3428, 1.55);
  const key = new THREE.DirectionalLight(0xffcfa0, 1.35);
  key.position.set(-1.6, 2.8, 4.8);
  const dashGlow = new THREE.PointLight(0xff8c38, 0.3, 10);
  dashGlow.position.set(-0.8, -1.6, 2.6);
  const rim = new THREE.DirectionalLight(0x88a8ff, 0.45);
  rim.position.set(1.5, 1.5, -4.5);
  const sigGlow = new THREE.PointLight(0x5cff6a, 0, 8);
  sigGlow.position.set(-1.1, -1.2, 2.4);
  mScene.add(hemi, key, dashGlow, rim, sigGlow);

  const flat = (color, extra) => new THREE.MeshLambertMaterial(Object.assign({ color, flatShading: true }, extra));
  const basic = (color, extra) => new THREE.MeshBasicMaterial(Object.assign({ color }, extra));

  // ── darkened 1975 Nova cab interior + live sunset/night rear window + back parcel shelf
  const cab = new THREE.Group();
  mScene.add(cab);
  const vinyl = flat(0x1f1916);
  const vinylLt = flat(0x2c231e);
  const seatMat = flat(0x30241c);

  // opaque dark cab backdrop so main world never bleeds through any corner of the mirror
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(32, 16), basic(0x161210));
  backWall.position.set(0, 0, -6.0);
  cab.add(backWall);

  // rear window sky backdrop (tracks main world sunset -> dusk -> night gradient)
  const bgSky = new THREE.Mesh(
    new THREE.PlaneGeometry(10.5, 3.4),
    new THREE.ShaderMaterial({
      uniforms: { top: skyU.top, hor: skyU.hor },
      depthWrite: false,
      vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: `varying vec2 vUv;uniform vec3 top,hor;
        void main(){
          float h=floor(clamp((vUv.y-0.18)/0.75,0.0,1.0)*14.0)/14.0;
          vec3 c=mix(hor,top,pow(h,0.65));
          gl_FragColor=vec4(c*0.85,1.0);
          #include <colorspace_fragment>
        }`,
    }),
  );
  bgSky.position.set(0, 0.55, -5.5);
  cab.add(bgSky);

  // silhouette horizon band in the back glass
  const horBand = new THREE.Mesh(new THREE.PlaneGeometry(10.5, 0.9), basic(0x15141c));
  horBand.position.set(0, -0.35, -5.35);
  cab.add(horBand);

  // tailgating NPC headlights in the rear window (flare when a car is right behind you)
  const tailGlowL = new THREE.Mesh(new THREE.CircleGeometry(0.18, 8), basic(0xfff0b8, { transparent: true, opacity: 0 }));
  const tailGlowR = new THREE.Mesh(new THREE.CircleGeometry(0.18, 8), basic(0xfff0b8, { transparent: true, opacity: 0 }));
  tailGlowL.position.set(1.55, 0.18, -5.15);
  tailGlowR.position.set(2.25, 0.18, -5.15);
  cab.add(tailGlowL, tailGlowR);

  // cab roof headliner, wide C-pillars framing the back glass, rear parcel shelf, and bench seats
  const addBox = (parent, mat, w, h, d, x, y, z, rz = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (rz) m.rotation.z = rz;
    parent.add(m);
    return m;
  };
  addBox(cab, vinyl, 24, 2.2, 4, 0, 2.55, -3.5);             // headliner
  addBox(cab, vinyl, 4.6, 6.2, 2, -6.7, 0.3, -4.4, 0.14);    // left C-pillar
  addBox(cab, vinyl, 4.6, 6.2, 2, 6.7, 0.3, -4.4, -0.14);    // right C-pillar
  addBox(cab, vinylLt, 22, 1.8, 2.6, 0, -1.25, -4.1);        // rear parcel shelf (top surface at y=-0.35)
  addBox(cab, seatMat, 2.8, 1.5, 0.55, -1.35, -1.22, -1.55); // driver bench seat back
  addBox(cab, seatMat, 2.8, 1.0, 0.55, 2.2, -1.38, -1.85);   // passenger side bench

  // tiny green bottles piling up on the rear parcel shelf as S.cash grows!
  const shelfBottles = [];
  const bGlass = flat(0x1f9a48, { emissive: 0x0a441a });
  const bLbl = basic(0xf2f2ea);
  const bCap = flat(0x2fae52);
  const bottleBodyGeo = new THREE.CylinderGeometry(0.085, 0.095, 0.34, 6);
  const bottleNeckGeo = new THREE.CylinderGeometry(0.036, 0.082, 0.16, 6);
  const bottleLblGeo = new THREE.CylinderGeometry(0.098, 0.098, 0.11, 6);
  const bottleCapGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.045, 6);
  for (let i = 0; i < 10; i++) {
    const bg = new THREE.Group();
    const bd = new THREE.Mesh(bottleBodyGeo, bGlass); bd.position.y = 0.17;
    const nk = new THREE.Mesh(bottleNeckGeo, bGlass); nk.position.y = 0.42;
    const lb = new THREE.Mesh(bottleLblGeo, bLbl); lb.position.y = 0.19;
    const cp = new THREE.Mesh(bottleCapGeo, bCap); cp.position.y = 0.52;
    bg.add(bd, nk, lb, cp);
    const bx = 0.55 + i * 0.33 + ((i * 7) % 3 - 1) * 0.04;
    const bz = -3.85 + ((i * 5) % 3 - 1) * 0.18;
    const tilt = ((i * 11) % 5 - 2) * 0.06;
    bg.position.set(bx, -0.35, bz);
    bg.rotation.z = tilt;
    bg.userData = { bx, by: -0.35, bz, tilt, ph: i * 1.7 };
    bg.visible = false;
    cab.add(bg);
    shelfBottles.push(bg);
  }

  // ── Wayne's low-poly 3D head (modeled after ref/face.jpg)
  const driver = new THREE.Group();
  driver.position.set(-1.35, -0.16, 0.15);
  mScene.add(driver);

  const skin = flat(0xf4a664);
  const skinNose = flat(0xf9b272);
  const skinEar = flat(0xe59655);
  const hairDark = flat(0x2f2318);
  const hairTipMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: false });
  const frameDark = flat(0x281c14);
  const frameSilver = basic(0xcdd2d8);
  const lensMat = basic(0xdff4ff, { transparent: true, opacity: 0.14 });
  const scleraMat = basic(0xfbfaf5);
  const pupilMat = basic(0x141010);
  const glintMat = basic(0xffffff);
  const browMat = basic(0x261a12);
  const mouthDark = basic(0x160e0e);
  const teethMat = basic(0xf8f7f2);
  const shirtMat = flat(0xf0efe9);

  // neck + white crew-neck T-shirt collar (moves gently with torso)
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.65, 8), skinEar);
  neck.position.set(0, -1.02, -0.05);
  const shoulders = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 1.05, 0.72, 10), shirtMat);
  shoulders.scale.set(1.18, 1, 0.68);
  shoulders.position.set(0, -1.48, -0.08);
  driver.add(neck, shoulders);

  // pivoting head group
  const head = new THREE.Group();
  head.position.set(0, 0.04, 0);
  driver.add(head);

  // sculpted slightly square-jawed warm head (matching ref/face.jpg)
  const headGeo = new THREE.IcosahedronGeometry(0.92, 2);
  {
    const p = headGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      y *= 1.12;
      // slightly broader, squarer lower cheeks + gently rounded chin
      if (y < 0) {
        const k = clamp(-y / 1.03, 0, 1);
        x *= 1 + 0.08 * (1 - k * 0.65);
        y *= 0.96;
      }
      if (z > 0.2) z = 0.2 + (z - 0.2) * 0.88; // softly flatten front face plane
      p.setXYZ(i, x, y, z);
    }
    headGeo.computeVertexNormals();
  }
  head.add(new THREE.Mesh(headGeo, skin));

  // ears
  for (const sd of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.19, 6, 5), skinEar);
    ear.scale.set(0.55, 1.25, 0.75);
    ear.position.set(sd * 0.9, -0.05, -0.02);
    head.add(ear);
  }

  // dark-brown back/crown hair cap tilted back so the warm forehead stays completely open (no headband!)
  const hairBack = new THREE.Mesh(new THREE.SphereGeometry(0.95, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.48), hairDark);
  hairBack.scale.set(1.01, 1.0, 0.96);
  hairBack.position.set(0, 0.20, -0.26);
  hairBack.rotation.x = -0.42;
  head.add(hairBack);
  for (const sd of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.66, 0.42), hairDark);
    side.position.set(sd * 0.88, 0.28, -0.02);
    side.rotation.z = sd * -0.12;
    head.add(side);
  }

  // spiky frosted-tip crown (sits cleanly at top hairline above open forehead)
  const spikes = [
    // front hairline spikes (high above forehead)
    [-0.64, 0.76, 0.34, 0.21, 0.38, 0.20, 0.46],
    [-0.38, 0.87, 0.42, 0.22, 0.42, 0.22, 0.22],
    [-0.13, 0.91, 0.45, 0.23, 0.45, 0.24, 0.06],
    [0.13, 0.91, 0.45, 0.23, 0.45, 0.24, -0.06],
    [0.38, 0.87, 0.42, 0.22, 0.42, 0.22, -0.22],
    [0.64, 0.76, 0.34, 0.21, 0.38, 0.20, -0.46],
    // mid-crown taller frosted spikes
    [-0.76, 0.68, 0.06, 0.24, 0.46, 0.04, 0.64],
    [-0.48, 0.90, 0.14, 0.26, 0.52, 0.08, 0.32],
    [-0.18, 0.97, 0.18, 0.27, 0.55, 0.08, 0.10],
    [0.18, 0.97, 0.18, 0.27, 0.55, 0.08, -0.10],
    [0.48, 0.90, 0.14, 0.26, 0.52, 0.08, -0.32],
    [0.76, 0.68, 0.06, 0.24, 0.46, 0.04, -0.64],
    // back crown spikes
    [-0.58, 0.82, -0.22, 0.26, 0.48, -0.15, 0.44],
    [-0.22, 0.95, -0.20, 0.28, 0.52, -0.12, 0.14],
    [0.22, 0.95, -0.20, 0.28, 0.52, -0.12, -0.14],
    [0.58, 0.82, -0.22, 0.26, 0.48, -0.15, -0.44],
  ];
  for (const [sx, sy, sz, rad, sh, rx, rz] of spikes) {
    const sp = new THREE.Mesh(makeFrostedSpike(rad, sh), hairTipMat);
    sp.position.set(sx, sy, sz);
    sp.rotation.set(rx, sx * 2.1, rz);
    head.add(sp);
  }

  // sculpted rounded nose + subtle Mii-style nose crease
  const noseBridge = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.32, 6), skinNose);
  noseBridge.position.set(0, -0.07, 0.84);
  noseBridge.rotation.x = 0.25;
  const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), skinNose);
  noseTip.scale.set(1.22, 0.85, 0.95);
  noseTip.position.set(0, -0.22, 0.92);
  const noseBase = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.032, 0.04), browMat);
  noseBase.position.set(0, -0.32, 0.88);
  head.add(noseBridge, noseTip, noseBase);

  // eyes (sclera + moving pupils + upper lashes + blinking eyelids + expressive eyebrows)
  const pupils = [], lids = [], brows = [];
  for (const sd of [-1, 1]) {
    const ex = sd * 0.34, ey = 0.04, ez = 0.83;
    const eyeGrp = new THREE.Group();
    eyeGrp.position.set(ex, ey, ez);
    head.add(eyeGrp);

    const scl = new THREE.Mesh(new THREE.CircleGeometry(0.16, 10), scleraMat);
    scl.scale.set(1.28, 0.78, 1);
    eyeGrp.add(scl);

    const lash = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.045, 0.02), pupilMat);
    lash.position.set(0, 0.11, 0.015);
    lash.rotation.z = sd * -0.06;
    eyeGrp.add(lash);

    const pup = new THREE.Group();
    pup.position.set(0, -0.01, 0.02);
    const iris = new THREE.Mesh(new THREE.CircleGeometry(0.082, 8), pupilMat);
    const glint = new THREE.Mesh(new THREE.CircleGeometry(0.026, 6), glintMat);
    glint.position.set(-0.028, 0.028, 0.005);
    pup.add(iris, glint);
    eyeGrp.add(pup);
    pupils.push(pup);

    // upper eyelid (scales Y from 0 = open to 1 = closed)
    const lid = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.28), skin);
    lid.position.set(0, 0.14, 0.03);
    lid.geometry.translate(0, -0.14, 0);
    lid.scale.y = 0.05;
    eyeGrp.add(lid);
    lids.push(lid);

    // curved dark eyebrow above glasses
    const brow = new THREE.Group();
    brow.position.set(ex, 0.32, 0.84);
    const bBar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.065, 0.05), browMat);
    bBar.rotation.z = sd * -0.1;
    brow.add(bBar);
    head.add(brow);
    brows.push({ g: brow, sd, baseY: 0.32, baseRot: sd * -0.1 });
  }

  // half-rim rectangular glasses (dark top brow bar + bridge + thin silver lower wire)
  const glasses = new THREE.Group();
  glasses.position.set(0, 0.04, 0.94);
  head.add(glasses);
  addBox(glasses, frameDark, 0.18, 0.048, 0.05, 0, 0.12, 0.01); // nose bridge
  for (const sd of [-1, 1]) {
    const gx = sd * 0.36;
    addBox(glasses, frameDark, 0.56, 0.062, 0.055, gx, 0.16, 0.01);       // bold dark upper rim
    addBox(glasses, frameDark, 0.055, 0.16, 0.055, sd * 0.63, 0.09, 0.01); // outer dark corner
    addBox(glasses, frameDark, 0.045, 0.12, 0.055, sd * 0.09, 0.10, 0.01); // inner dark corner
    addBox(glasses, frameDark, 0.05, 0.055, 0.95, sd * 0.78, 0.11, -0.45); // temple arm back to ear
    addBox(glasses, frameDark, 0.16, 0.055, 0.05, sd * 0.71, 0.12, 0.0);   // temple hinge
    // thin silver-grey lower half-rim wire
    addBox(glasses, frameSilver, 0.53, 0.024, 0.025, gx, -0.15, 0.01);
    addBox(glasses, frameSilver, 0.024, 0.24, 0.025, sd * 0.62, -0.04, 0.01);
    addBox(glasses, frameSilver, 0.024, 0.20, 0.025, sd * 0.095, -0.05, 0.01);
    // subtle translucent glass lens
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.51, 0.28), lensMat);
    lens.position.set(gx, 0.0, 0.005);
    glasses.add(lens);
  }

  // expressive mouth shapes (swapped cleanly by mood)
  const mouth = new THREE.Group();
  mouth.position.set(0, -0.56, 0.85);
  head.add(mouth);

  const mSmile = new THREE.Group();
  {
    const cav = new THREE.Mesh(new THREE.CircleGeometry(0.26, 10, Math.PI, Math.PI), mouthDark);
    cav.scale.set(1.45, 0.72, 1);
    cav.position.set(0, 0.06, 0);
    const teeth = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.085), teethMat);
    teeth.position.set(0, 0.015, 0.01);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.026, 0.02), mouthDark);
    lip.position.set(0, 0.06, 0.015);
    mSmile.add(cav, teeth, lip);
  }
  const mOpen = new THREE.Group();
  {
    const cav = new THREE.Mesh(new THREE.CircleGeometry(0.19, 10), mouthDark);
    cav.scale.set(1.15, 1.05, 1);
    const teeth = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.065), teethMat);
    teeth.position.set(0, 0.11, 0.01);
    mOpen.add(cav, teeth);
    mOpen.visible = false;
  }
  const mWince = new THREE.Group();
  {
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.15), mouthDark);
    const teeth = new THREE.Mesh(new THREE.PlaneGeometry(0.50, 0.095), teethMat);
    teeth.position.z = 0.01;
    mWince.add(bg, teeth);
    mWince.visible = false;
  }
  const mFrown = new THREE.Group();
  {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.055, 0.03), mouthDark);
    bar.rotation.z = 0.06;
    mFrown.add(bar);
    mFrown.visible = false;
  }
  mouth.add(mSmile, mOpen, mWince, mFrown);

  // ── pre-rendered "Pine Tree / FRESH" hanging air freshener sprite (after ref/tree.png)
  const treeSprite = document.createElement('canvas');
  treeSprite.width = 120; treeSprite.height = 176;
  {
    const g = treeSprite.getContext('2d');
    const cx = 60;
    const outline = () => {
      g.beginPath();
      g.moveTo(cx, 5);
      // right silhouette: scalloped pine boughs down to flared trunk + pedestal base
      g.quadraticCurveTo(cx + 5, 13, cx + 11, 20);
      g.quadraticCurveTo(cx + 12, 23, cx + 9, 25);
      g.quadraticCurveTo(cx + 21, 33, cx + 25, 42);
      g.quadraticCurveTo(cx + 25, 46, cx + 16, 46);
      g.quadraticCurveTo(cx + 30, 56, cx + 34, 64);
      g.quadraticCurveTo(cx + 34, 68, cx + 24, 68);
      g.quadraticCurveTo(cx + 42, 79, cx + 46, 87);
      g.quadraticCurveTo(cx + 47, 91, cx + 43, 93);
      g.quadraticCurveTo(cx + 50, 99, cx + 47, 105);
      g.quadraticCurveTo(cx + 44, 108, cx + 39, 108);
      g.quadraticCurveTo(cx + 53, 114, cx + 50, 123);
      g.quadraticCurveTo(cx + 45, 130, cx + 31, 128);
      g.quadraticCurveTo(cx + 23, 125, cx + 15, 128);
      g.quadraticCurveTo(cx + 14, 137, cx + 20, 144);
      g.lineTo(cx + 32, 144);
      g.quadraticCurveTo(cx + 36, 144, cx + 36, 148);
      g.lineTo(cx + 36, 165);
      g.quadraticCurveTo(cx + 36, 169, cx + 32, 169);
      // bottom across to left pedestal corner
      g.lineTo(cx - 32, 169);
      g.quadraticCurveTo(cx - 36, 169, cx - 36, 165);
      g.lineTo(cx - 36, 148);
      g.quadraticCurveTo(cx - 36, 144, cx - 32, 144);
      g.lineTo(cx - 20, 144);
      // left silhouette mirrored back up to tip
      g.quadraticCurveTo(cx - 14, 137, cx - 15, 128);
      g.quadraticCurveTo(cx - 23, 125, cx - 31, 128);
      g.quadraticCurveTo(cx - 45, 130, cx - 50, 123);
      g.quadraticCurveTo(cx - 53, 114, cx - 39, 108);
      g.quadraticCurveTo(cx - 44, 108, cx - 47, 105);
      g.quadraticCurveTo(cx - 50, 99, cx - 43, 93);
      g.quadraticCurveTo(cx - 47, 91, cx - 46, 87);
      g.quadraticCurveTo(cx - 42, 79, cx - 24, 68);
      g.quadraticCurveTo(cx - 34, 68, cx - 34, 64);
      g.quadraticCurveTo(cx - 30, 56, cx - 16, 46);
      g.quadraticCurveTo(cx - 25, 46, cx - 25, 42);
      g.quadraticCurveTo(cx - 21, 33, cx - 9, 25);
      g.quadraticCurveTo(cx - 12, 23, cx - 11, 20);
      g.quadraticCurveTo(cx - 5, 13, cx, 5);
      g.closePath();
    };

    outline();
    g.fillStyle = '#05361d';
    g.fill();
    g.strokeStyle = '#021f10';
    g.lineWidth = 2.5;
    g.stroke();

    // tilted white "Pine Tree" banner across the boughs (shaded ~50% to sit inside cab lighting)
    g.save();
    g.translate(cx, 88);
    g.rotate(-0.165);
    g.fillStyle = '#808682';
    g.fillRect(-37, -10.5, 74, 21);
    g.fillStyle = '#04321a';
    g.font = '900 14px "Trebuchet MS","Arial Black",Helvetica,Arial,sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('Pine Tree', 0, 1, 68);
    g.restore();

    // bottom pedestal white "FRESH" inset label
    g.fillStyle = '#808682';
    g.fillRect(cx - 28, 149, 56, 15);
    g.fillStyle = '#04321a';
    g.font = '700 12px Helvetica,Arial,sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if ('letterSpacing' in g) g.letterSpacing = '1px';
    g.fillText('FRESH', cx + 0.5, 157.2, 50);
    if ('letterSpacing' in g) g.letterSpacing = '0px';

    // punched hole near the tip for the hanging string
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.arc(cx, 19, 4.4, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'source-over';
  }

  // ── bake static 1975 Nova chrome/black mirror frame + mounting stalk onto offscreen bezelBg
  const bezelBg = document.createElement('canvas');
  let bezelReady = false;
  function drawBezel(s) {
    const cssW = mirrorEl.clientWidth || Math.min(372, innerWidth * 0.36);
    const w = Math.max(1, Math.round(cssW / s));
    const h = Math.max(1, Math.round(cssW * MH / MW / s));
    if (mirrorEl.width === w && mirrorEl.height === h && bezelReady) return;
    mirrorEl.width = w; mirrorEl.height = h;
    bezelBg.width = w; bezelBg.height = h;
    bezelReady = true;
    const g = bezelBg.getContext('2d');
    g.clearRect(0, 0, w, h);
    g.save();
    g.scale(w / MW, h / MH);

    // roof mounting stalk
    g.fillStyle = '#24262b';
    g.fillRect(116, 0, 16, 18);
    g.fillStyle = '#7e828a';
    g.fillRect(119, 0, 5, 16);
    g.fillStyle = '#484b52';
    g.fillRect(108, 0, 32, 4);

    // bottom day/night flipper tab
    g.fillStyle = '#222428';
    rrect(g, 114, 91, 20, 10, 3); g.fill();
    g.fillStyle = '#8b8f98';
    g.fillRect(118, 96, 12, 3);

    // outer black vinyl mirror housing
    g.fillStyle = '#15161a';
    rrect(g, 4, 14, 240, 80, 12); g.fill();
    g.strokeStyle = '#44464e'; g.lineWidth = 2;
    rrect(g, 5, 15, 238, 78, 11); g.stroke();

    // brushed chrome inner rim
    g.strokeStyle = '#c4c7ce'; g.lineWidth = 2.5;
    rrect(g, 10, 20, 228, 68, 7); g.stroke();

    // punch transparent hole for the 3D WebGL mirror view
    g.clearRect(GX0, GY0, GW, GH);

    // subtle diagonal mirror glass glare across the upper-right
    g.save();
    g.beginPath(); g.rect(GX0, GY0, GW, GH); g.clip();
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.beginPath();
    g.moveTo(GX0 + 145, GY0); g.lineTo(GX0 + 172, GY0);
    g.lineTo(GX0 + 135, GY0 + GH); g.lineTo(GX0 + 108, GY0 + GH);
    g.closePath(); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.09)';
    g.beginPath();
    g.moveTo(GX0 + 180, GY0); g.lineTo(GX0 + 189, GY0);
    g.lineTo(GX0 + 152, GY0 + GH); g.lineTo(GX0 + 143, GY0 + GH);
    g.closePath(); g.fill();
    // subtle top inner shadow lip
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.fillRect(GX0, GY0, GW, 3);
    g.restore();

    g.restore();
    drawOverlay();
  }

  // animation state
  const st = {
    hx: 0, hy: 0, hz: 0, py: 0,
    eyeX: 0, eyeY: 0,
    blinkT: 2.4, blink: 0,
    reactKind: '', reactT: 0,
    glassTilt: 0, glassVel: 0,
    tailFlare: 0,
    headJoltY: 0, headJoltZ: 0,
    // hanging pine tree air freshener pendulum + 3D twist + vertical bounce
    treeAng: 0, treeAngV: 0,
    treeTwist: 0, treeTwistV: 0,
    treeBob: 0, treeBobV: 0,
    prevV: 0,
  };

  function drawOverlay() {
    const w = mirrorEl.width, h = mirrorEl.height;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;
    if (bezelReady) ctx.drawImage(bezelBg, 0, 0, w, h);

    // draw hanging Pine Tree air freshener below the mirror bezel
    ctx.save();
    ctx.scale(w / MW, h / MH);
    ctx.translate(TREE_PX, TREE_PY);
    ctx.rotate(st.treeAng);

    const holeY = TREE_STR + 19 / 176 * TREE_H + st.treeBob;
    const topY = TREE_STR + st.treeBob;

    // elastic dark-green hanging string V-loop from the bottom of the mirror to the punched hole
    ctx.strokeStyle = '#0b2e1a';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-2.4, 0); ctx.lineTo(0, holeY);
    ctx.moveTo(2.4, 0); ctx.lineTo(0, holeY);
    ctx.stroke();

    // cardboard tree with horizontal 3D foreshortening when twisting around its string
    const rawCos = Math.cos(st.treeTwist);
    const sx = (rawCos < 0 ? -1 : 1) * Math.max(0.14, Math.abs(rawCos));
    ctx.save();
    ctx.translate(0, topY);
    ctx.scale(sx, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(treeSprite, -TREE_W / 2, 0, TREE_W, TREE_H);
    ctx.restore();

    ctx.restore();
  }

  function react(kind, dur = 1.2) {
    if (kind === 'crash') {
      st.reactKind = 'crash'; st.reactT = Math.max(st.reactT, dur);
      const dir = Math.random() < 0.5 ? -1 : 1;
      st.glassVel += dir * 2.8;
      st.headJoltY = -0.18; st.headJoltZ = dir * 0.25;
      // whip the hanging pine tree sideways, spin it on its string, and bounce it!
      st.treeAngV += dir * (5.2 + Math.random() * 3.2);
      st.treeTwistV += -dir * (7.5 + Math.random() * 6.5);
      st.treeBobV -= 24;
    } else if (kind === 'happy' && st.reactKind !== 'crash') {
      st.reactKind = 'happy'; st.reactT = Math.max(st.reactT, dur);
    } else if (kind === 'tail') {
      st.tailFlare = Math.max(st.tailFlare, dur);
    }
  }

  function update(dt, S, inp, night, tailNear) {
    const show = S.mode === 'play' || S.mode === 'pause' || S.mode === 'over';
    mirrorEl.classList.toggle('show', show);
    if (!show) return;

    if (st.reactT > 0) {
      st.reactT = Math.max(0, st.reactT - dt);
      if (st.reactT <= 0) st.reactKind = '';
    }
    if (st.tailFlare > 0) st.tailFlare = Math.max(0, st.tailFlare - dt);

    // blink timer
    st.blinkT -= dt;
    if (st.blinkT <= 0) {
      st.blink = 0.14;
      st.blinkT = 2.4 + Math.random() * 3.2;
    }
    if (st.blink > 0) st.blink = Math.max(0, st.blink - dt);

    // choose active expression
    let mood = 'chill';
    if (st.reactKind === 'crash') mood = 'crash';
    else if (S.fuel <= 0) mood = 'sad';
    else if (st.reactKind === 'happy') mood = 'happy';
    else if (S.skid > 0.45 || inp.boost || S.sp > 30) mood = 'stoked';
    else if (S.fuel < 15 || S.warn.TEMP) mood = 'worried';

    // physics-driven head motion (lateral lean, corner gaze, bumps, braking nod, boost kickback)
    const k6 = 1 - Math.exp(-6 * dt), k10 = 1 - Math.exp(-10 * dt);
    const targetYaw = clamp(-S.steer * 0.26 - S.yawV * 0.08, -0.34, 0.34);
    const targetRoll = clamp((S.roll || 0) * 1.15 - S.steer * 0.08 + st.headJoltZ, -0.32, 0.32);
    const targetPitch = clamp((inp.boost ? -0.18 : 0) + (S.pitch || 0) * 1.8 + (mood === 'worried' ? 0.08 : 0), -0.22, 0.24);
    const bump = (S.offroad ? Math.sin(S.time * 24) * 0.055 : Math.sin(S.time * 13) * 0.015) * Math.min(1, S.sp / 8)
      + (S.fuel > 0 ? Math.sin(S.time * 38) * 0.006 : 0)
      + (S.shake || 0) * (Math.random() - 0.5) * 0.25;

    st.headJoltY *= Math.exp(-8 * dt);
    st.headJoltZ *= Math.exp(-7 * dt);
    st.hy = lerp(st.hy, targetYaw, k6);
    st.hz = lerp(st.hz, targetRoll, k6);
    st.hx = lerp(st.hx, targetPitch, k6);
    st.py = lerp(st.py, bump + st.headJoltY, k10);

    head.rotation.set(st.hx, st.hy, st.hz, 'YXZ');
    head.position.y = 0.04 + st.py;
    driver.position.x = -1.35 - st.hz * 0.32;

    // springy glasses knock-askew on crash
    st.glassVel += (-28 * st.glassTilt - 5.5 * st.glassVel) * dt;
    st.glassTilt = clamp(st.glassTilt + st.glassVel * dt, -0.24, 0.24);
    glasses.rotation.z = st.glassTilt;

    // eye tracking: glance into turns, down at dash when worried, wide when stoked
    const glanceDown = mood === 'worried' && Math.sin(S.time * 1.4) > 0.2 ? -0.055 : 0;
    const tEyeX = clamp(-S.steer * 0.085, -0.09, 0.09);
    const tEyeY = mood === 'stoked' ? 0.02 : glanceDown;
    st.eyeX = lerp(st.eyeX, tEyeX, k10);
    st.eyeY = lerp(st.eyeY, tEyeY, k10);
    for (const p of pupils) p.position.set(st.eyeX, -0.01 + st.eyeY, 0.02);

    // eyelids (blink or crash squint)
    const lidShut = st.blink > 0 ? 1.0 : mood === 'crash' ? 0.68 : mood === 'sad' ? 0.32 : 0.04;
    for (const l of lids) l.scale.y = lerp(l.scale.y, lidShut, 1 - Math.exp(-24 * dt));

    // eyebrows
    for (const b of brows) {
      let dy = 0, dr = 0;
      if (mood === 'happy') { dy = 0.065; dr = b.sd * -0.08; }
      else if (mood === 'stoked') { dy = 0.08; dr = b.sd * -0.14; }
      else if (mood === 'crash') { dy = -0.045; dr = b.sd * 0.26; }
      else if (mood === 'worried' || mood === 'sad') { dy = 0.03; dr = b.sd * -0.24; }
      b.g.position.y = lerp(b.g.position.y, b.baseY + dy, k10);
      b.g.rotation.z = lerp(b.g.rotation.z, dr, k10);
    }

    // mouth
    mSmile.visible = mood === 'chill' || mood === 'happy';
    mSmile.scale.set(mood === 'happy' ? 1.18 : 1.0, mood === 'happy' ? 1.32 : 1.0, 1);
    mOpen.visible = mood === 'stoked';
    mWince.visible = mood === 'crash';
    mFrown.visible = mood === 'worried' || mood === 'sad';

    // rear parcel shelf bottles: reflect current deposit cash (up to 10 visible bottles), rattling with bumps!
    const nBot = Math.min(shelfBottles.length, Math.floor(S.cash / 0.10 + 1e-4));
    const rattle = (S.offroad ? 0.09 : 0.025) * Math.min(1, S.sp / 10) + (S.shake || 0) * 0.22;
    for (let i = 0; i < shelfBottles.length; i++) {
      const b = shelfBottles[i];
      b.visible = i < nBot;
      if (b.visible) {
        const u = b.userData;
        b.position.y = u.by + Math.abs(Math.sin(S.time * 16 + u.ph)) * rattle;
        b.rotation.z = u.tilt + Math.sin(S.time * 14 + u.ph) * rattle * 1.4;
      }
    }

    // rear window tailgating headlights flare
    const flare = clamp((tailNear ? 0.72 : 0) + st.tailFlare * 0.6, 0, 0.95) * lerp(0.35, 1.0, night);
    tailGlowL.material.opacity = tailGlowR.material.opacity = flare;
    const hOff = -S.steer * 0.6;
    tailGlowL.position.x = 1.45 + hOff;
    tailGlowR.position.x = 2.15 + hOff;

    // lighting synced to sunset -> night + warm orange dash glow + green blinker bounce
    key.color.copy(skyU.hor.value).lerp(new THREE.Color(0xffffff), 0.35);
    key.intensity = lerp(1.5, 0.55, night);
    hemi.intensity = lerp(1.35, 0.72, night);
    dashGlow.intensity = lerp(0.2, 1.85, night) * (S.fuel > 0 ? 1 : 0.2);
    const sigLit = S.haz ? S.hazOn : S.sigOn;
    sigGlow.intensity = sigLit ? lerp(0.25, 1.1, night) : 0;

    // hanging Pine Tree pendulum + twist + bounce physics
    const dv = dt > 1e-4 ? clamp((S.v - st.prevV) / dt, -35, 35) : 0;
    st.prevV = S.v;
    // steering left (S.steer > 0) swings the tree to the right (negative canvas angle)
    const latForce = -(S.steer * Math.min(S.sp, 26) * 0.75 + S.yawV * 5.2 - (S.roll || 0) * 14);
    const roadJitter = ((S.offroad ? 5.5 : 1.1) * Math.sin(S.time * 19) * Math.min(1, S.sp / 8))
      + (S.shake || 0) * (Math.random() - 0.5) * 18;
    const idleSway = S.fuel > 0 ? Math.sin(S.time * 2.7) * 0.25 : 0;
    const angAcc = -22 * Math.sin(st.treeAng) - 2.1 * st.treeAngV + latForce + roadJitter + idleSway;
    st.treeAngV += angAcc * dt;
    st.treeAng = clamp(st.treeAng + st.treeAngV * dt, -1.25, 1.25);
    if (Math.abs(st.treeAng) >= 1.24) st.treeAngV *= -0.35;

    // natural twist around the elastic string from rapid swing changes + hard acceleration/braking
    const twistAcc = -5.5 * st.treeTwist - 1.5 * st.treeTwistV + st.treeAngV * 1.1 + (Math.abs(dv) > 8 ? dv * 0.08 : 0) + (inp.boost ? 3.5 : 0);
    st.treeTwistV += twistAcc * dt;
    st.treeTwist += st.treeTwistV * dt;

    // subtle vertical bounce on off-road bumps, braking/boost, and crashes
    const bobForce = (S.offroad ? Math.sin(S.time * 24) * 18 * Math.min(1, S.sp / 8) : 0) - dv * 0.45;
    st.treeBobV += (-70 * st.treeBob - 7.5 * st.treeBobV + bobForce) * dt;
    st.treeBob = clamp(st.treeBob + st.treeBobV * dt, -6, 6);

    drawOverlay();
  }

  function render(renderer, S) {
    if (S.mode !== 'play' && S.mode !== 'pause' && S.mode !== 'over') return;
    const rect = mirrorEl.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;
    const cw = renderer.domElement.width, ch = renderer.domElement.height;
    // slightly oversize scissor by 1 logical px inside bezel border so no gaps ever show at rounded corners
    const x0 = rect.left + (GX0 - 1) / MW * rect.width;
    const y0 = rect.top + (GY0 - 1) / MH * rect.height;
    const rw = (GW + 2) / MW * rect.width;
    const rh = (GH + 2) / MH * rect.height;
    const vx = Math.max(0, Math.round(x0 / innerWidth * cw));
    const vw = Math.max(1, Math.min(cw - vx, Math.round(rw / innerWidth * cw)));
    const vh = Math.max(1, Math.min(ch, Math.round(rh / innerHeight * ch)));
    const vy = Math.max(0, ch - Math.round((y0 + rh) / innerHeight * ch));
    mCam.aspect = vw / vh;
    mCam.updateProjectionMatrix();

    renderer.setScissorTest(true);
    renderer.setScissor(vx, vy, vw, vh);
    renderer.setViewport(vx, vy, vw, vh);
    renderer.clearDepth();
    renderer.render(mScene, mCam);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cw, ch);
  }

  return { resize: drawBezel, update, render, react, scene: mScene, head, glasses };
}
