import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const app = document.getElementById('app');

// ---------------------------------------------------------------- renderer
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
app.appendChild(renderer.domElement);

// environment — needed so iridescence/reflections actually read
const pmrem = new THREE.PMREMGenerator(renderer);
const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);

// ---------------------------------------------------------------- scene
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05060a);
scene.environment = envRT.texture;

const FOV = 45;
const CAM_Z = 14;
const camera = new THREE.PerspectiveCamera(FOV, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 0, CAM_Z);

// moving key light for travelling glints
const key = new THREE.PointLight(0x88bbff, 60, 0, 2);
key.position.set(4, 4, 8);
scene.add(key);
const rim = new THREE.PointLight(0xff77cc, 30, 0, 2);
rim.position.set(-6, -3, 6);
scene.add(rim);
scene.add(new THREE.AmbientLight(0x223044, 0.6));

// ---------------------------------------------------------------- scale geometry (domed disc)
function makeScaleGeometry() {
  const R = 0.55;
  const geo = new THREE.CircleGeometry(R, 28);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    const r = Math.sqrt(x * x + y * y) / R;          // 0 at center, 1 at edge
    pos.setZ(i, Math.cos(r * Math.PI * 0.5) * 0.2);  // dome forward
  }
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
  envMapIntensity: 1.4,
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

      float infl = hov * 1.0 + rip * 0.85 + idle * 0.05;
      vInfl = infl;

      // lift the top edge of each scale more than the base => it rears up
      float topFactor = (position.y + 0.55);
      transformed.z  += infl * (0.22 + topFactor * 0.75);
      // splay outward from the cursor
      transformed.xy += normalize(iCenter.xy - uMouse.xy + 1e-4) * hov * 0.10;`);

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying float vInfl;`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(0.18, 0.45, 0.95) * clamp(vInfl, 0.0, 1.0) * 0.7;`);
};

// ---------------------------------------------------------------- instanced grid
const scaleGeo = makeScaleGeometry();
let mesh = null;
const SPACING_X = 0.60;
const SPACING_Y = 0.40; // rows overlap vertically like real scales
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
      // lower rows sit slightly in front so they overlap the row above
      p.set(x, y, (rows - r) * 0.012);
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
const ndc = new THREE.Vector2(999, 999);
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
