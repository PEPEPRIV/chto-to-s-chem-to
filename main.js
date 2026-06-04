import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const app = document.getElementById('app');

// ---------------------------------------------------------------- renderer
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;
app.appendChild(renderer.domElement);

// environment — needed so iridescence/reflections actually read
const pmrem = new THREE.PMREMGenerator(renderer);
const envRT = pmrem.fromScene(new RoomEnvironment(), 0.5);

// ---------------------------------------------------------------- scene
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05060a);
scene.environment = envRT.texture;

const FOV = 45;
const CAM_Z = 14;
const camera = new THREE.PerspectiveCamera(FOV, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 0, CAM_Z);

// even fill so the whole field reads, + drifting point lights for travelling glints
scene.add(new THREE.HemisphereLight(0x9fc4ff, 0x301a40, 1.15));
const fill = new THREE.DirectionalLight(0xffffff, 0.9);
fill.position.set(2, 3, 6);
scene.add(fill);
const key = new THREE.PointLight(0x99ccff, 70, 0, 2);
key.position.set(4, 4, 8);
scene.add(key);
const rim = new THREE.PointLight(0xff77cc, 55, 0, 2);
rim.position.set(-6, -3, 6);
scene.add(rim);

// ---------------------------------------------------------------- scale geometry (domed teardrop, nose down)
const SCALE_L = 0.95; // length from origin down to the nose (used by shader too)
function makeScaleGeometry() {
  const R = 0.5;     // half-width of the rounded top
  const L = SCALE_L; // length down to the pointed nose
  const DOME = 0.16; // forward bulge

  // outline of a downward teardrop, starting at the right (R,0)
  const outline = [];
  const segTop = 20, segSide = 10;
  for (let i = 0; i <= segTop; i++) {                 // rounded top: (R,0) → over → (-R,0)
    const a = Math.PI * i / segTop;
    outline.push(new THREE.Vector2(Math.cos(a) * R, Math.sin(a) * R));
  }
  for (let i = 1; i <= segSide; i++) {                // left flank down to the nose (0,-L)
    const t = i / segSide, u = 1 - t;
    outline.push(new THREE.Vector2(
      u * u * (-R) + 2 * u * t * (-R * 0.5) + t * t * 0,
      u * u * 0 + 2 * u * t * (-L * 0.55) + t * t * (-L),
    ));
  }
  for (let i = 1; i < segSide; i++) {                 // right flank back up to (R,0)
    const t = i / segSide, u = 1 - t;
    outline.push(new THREE.Vector2(
      u * u * 0 + 2 * u * t * (R * 0.5) + t * t * R,
      u * u * (-L) + 2 * u * t * (-L * 0.55) + t * t * 0,
    ));
  }
  const n = outline.length;

  // centroid — rings shrink toward it to build a smooth dome
  let cx = 0, cy = 0;
  for (const p of outline) { cx += p.x; cy += p.y; }
  cx /= n; cy /= n;

  const RINGS = 5;
  const positions = [cx, cy, DOME];                   // vertex 0 = domed center
  for (let k = 1; k <= RINGS; k++) {
    const s = k / RINGS;                              // 0 center … 1 outline
    const z = Math.cos(s * Math.PI * 0.5) * DOME;
    for (let i = 0; i < n; i++) {
      positions.push(cx + (outline[i].x - cx) * s, cy + (outline[i].y - cy) * s, z);
    }
  }

  const indices = [];
  for (let i = 0; i < n; i++) {                       // center fan → first ring
    indices.push(0, 1 + i, 1 + (i + 1) % n);
  }
  for (let k = 1; k < RINGS; k++) {                   // ring k → ring k+1
    const b0 = 1 + (k - 1) * n, b1 = 1 + k * n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      indices.push(b0 + i, b1 + i, b0 + j, b0 + j, b1 + i, b1 + j);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------- material with rustle displacement
const baseMaterial = new THREE.MeshPhysicalMaterial({
  metalness: 0.55,
  roughness: 0.22,
  iridescence: 1.0,
  iridescenceIOR: 1.32,
  iridescenceThicknessRange: [120, 420],
  clearcoat: 0.6,
  clearcoatRoughness: 0.25,
  envMapIntensity: 1.7,
  side: THREE.DoubleSide, // nose lifts and exposes the underside
});

const uniforms = {
  uTime: { value: 0 },
  uMouse: { value: new THREE.Vector3(999, 999, 0) },
  uRippleOrigin: { value: new THREE.Vector2(999, 999) },
  uRippleTime: { value: -10 },
};

baseMaterial.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, uniforms);

  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      uniform float uTime;
      uniform vec3  uMouse;
      uniform vec2  uRippleOrigin;
      uniform float uRippleTime;
      varying float vInfl;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3  iCenter = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;

      // hover: scales near the cursor stand up
      float dM  = distance(iCenter.xy, uMouse.xy);
      float hov = smoothstep(2.4, 0.0, dM);

      // travelling shockwave that follows the cursor — the "rustle"
      float age  = uTime - uRippleTime;
      float dR   = distance(iCenter.xy, uRippleOrigin);
      float ring = sin((dR - age * 7.0) * 2.3);
      float rip  = ring * exp(-dR * 0.20) * exp(-age * 2.2) * step(0.0, age);

      // gentle idle breathing so it's alive at rest
      float idle = sin(iCenter.x * 1.3 + iCenter.y * 0.8 + uTime * 1.4) * 0.5 + 0.5;

      float infl = hov * 1.0 + rip * 0.30 + idle * 0.04;
      vInfl = infl;

      // lift ONLY the downward nose: 0 at the rounded top, 1 at the tip.
      // No scaling/splay — the rounded top stays pinned, the nose rears up.
      float nose = clamp(-position.y / ${SCALE_L.toFixed(2)}, 0.0, 1.0);
      transformed.z += infl * (0.04 + nose * 0.95);`);

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying float vInfl;`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(0.18, 0.45, 0.95) * clamp(vInfl, 0.0, 1.0) * 0.22;`);
};

// ---------------------------------------------------------------- instanced grid
const scaleGeo = makeScaleGeometry();
let mesh = null;
const SPACING_X = 0.52;
const SPACING_Y = 0.34; // rows overlap heavily so noses tuck over the row below
const palette = [
  new THREE.Color(0x0a2a3a),
  new THREE.Color(0x12203f),
  new THREE.Color(0x1a1238),
  new THREE.Color(0x0f3340),
];

function buildGrid() {
  if (mesh) { scene.remove(mesh); mesh.dispose(); }

  const visH = 2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2) * CAM_Z;
  const visW = visH * camera.aspect;
  const cols = Math.ceil(visW / SPACING_X) + 4;
  const rows = Math.ceil(visH / SPACING_Y) + 6;
  const count = cols * rows;

  mesh = new THREE.InstancedMesh(scaleGeo, baseMaterial, count);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const c = new THREE.Color();

  let i = 0;
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * SPACING_X * 0.5;
    for (let col = 0; col < cols; col++) {
      const x = (col - cols / 2) * SPACING_X + offset;
      const y = (r - rows / 2) * SPACING_Y;
      // upper rows sit slightly in front so their noses drape over the row below
      p.set(x, y, r * 0.012);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);

      c.copy(palette[(r * 7 + col) % palette.length]).offsetHSL((Math.random() - 0.5) * 0.04, 0, (Math.random() - 0.5) * 0.06);
      mesh.setColorAt(i, c);
      i++;
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
}
buildGrid();

// ---------------------------------------------------------------- mouse → world
const raycaster = new THREE.Raycaster();
const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const ndc = new THREE.Vector2(0, 0); // also drives camera parallax — must start centered
const world = new THREE.Vector3(999, 999, 0);
const last = new THREE.Vector2(999, 999);
const clock = new THREE.Clock();
let hinted = false;

function onMove(clientX, clientY) {
  ndc.x = (clientX / window.innerWidth) * 2 - 1;
  ndc.y = -(clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);
  raycaster.ray.intersectPlane(plane, world);
  uniforms.uMouse.value.copy(world);

  // retrigger the shockwave when the cursor has moved enough → continuous rustle trail
  if (last.distanceTo(world) > 0.18) {
    uniforms.uRippleOrigin.value.set(world.x, world.y);
    uniforms.uRippleTime.value = clock.getElapsedTime();
    last.set(world.x, world.y);
  }

  if (!hinted) {
    hinted = true;
    document.querySelector('.hint')?.classList.add('fade');
  }
}

window.addEventListener('pointermove', (e) => onMove(e.clientX, e.clientY));
window.addEventListener('pointerdown', (e) => {
  onMove(e.clientX, e.clientY);
  uniforms.uRippleOrigin.value.set(world.x, world.y);
  uniforms.uRippleTime.value = clock.getElapsedTime();
});

// ---------------------------------------------------------------- resize
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  buildGrid();
});

// ---------------------------------------------------------------- loop
function animate() {
  const t = clock.getElapsedTime();
  uniforms.uTime.value = t;

  // drifting lights give moving glints across the iridescence
  key.position.set(Math.sin(t * 0.4) * 7, Math.cos(t * 0.3) * 5, 8);
  rim.position.set(Math.cos(t * 0.25) * -7, Math.sin(t * 0.35) * 4, 6);

  // subtle camera parallax toward the cursor
  camera.position.x += (ndc.x * 1.2 - camera.position.x) * 0.03;
  camera.position.y += (ndc.y * 1.2 - camera.position.y) * 0.03;
  camera.lookAt(0, 0, 0);

  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}
animate();
