// What both 3D pictures share: light, paint, simple shapes, and a guard that keeps them smooth.
import {
  AmbientLight, Color, DirectionalLight, ExtrudeGeometry, Group, Mesh, MeshPhysicalMaterial, VSMShadowMap,
  PMREMGenerator, RoomEnvironment, Scene, Shape, WebGLRenderer
} from './vendor/three.js';

/** A renderer, or null (and a plain picture instead) when the browser has no WebGL. */
export function createRenderer(canvas) {
  try {
    const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); // sharp enough behind the text, and much lighter than 2
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = VSMShadowMap; // the only type with a wide, soft edge
    return renderer;
  } catch {
    document.documentElement.classList.add('no-webgl');
    return null;
  }
}

/** An empty scene with the light of a bright room and one sun that casts the shadows. */
export function createScene(renderer) {
  const scene = new Scene();
  scene.environment = new PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.42;
  scene.add(new AmbientLight('#ffffff', 0.35));
  const sun = new DirectionalLight('#ffffff', 2);
  sun.position.set(-3, 4.5, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 9;
  sun.shadow.blurSamples = 8;
  sun.shadow.bias = -0.0006;
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 24 });
  scene.add(sun);
  return scene;
}

export const paint = color => new MeshPhysicalMaterial({ color: new Color(color), roughness: 0.34, metalness: 0.05, clearcoat: 0.9, clearcoatRoughness: 0.16 });

/** A rectangle with round corners, from its half width and half height. */
export function plate(w, h, r) {
  const s = new Shape();
  s.moveTo(-w + r, -h); s.lineTo(w - r, -h); s.quadraticCurveTo(w, -h, w, -h + r); s.lineTo(w, h - r); s.quadraticCurveTo(w, h, w - r, h);
  s.lineTo(-w + r, h); s.quadraticCurveTo(-w, h, -w, h - r); s.lineTo(-w, -h + r); s.quadraticCurveTo(-w, -h, -w + r, -h);
  return s;
}
export function polygon(...points) {
  const s = new Shape();
  points.forEach(([x, y], index) => (index ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}
export function disc(x, y, radius) {
  const s = new Shape();
  s.absarc(x, y, radius, 0, Math.PI * 2);
  return s;
}
/** The same shape with a hole in it. */
export function pierced(shape, hole) {
  shape.holes.push(hole);
  return shape;
}

/** A thin solid with softened edges whose back is at `z`. */
export function thin(shape, depth, z = 0, curveSegments = 14) {
  const geometry = new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.016, bevelOffset: -0.016, bevelSegments: 3, curveSegments });
  geometry.translate(0, 0, z);
  return geometry;
}

/** One object made of [geometry, material] pairs. */
export function assemble(parts) {
  const group = new Group();
  for (const [geometry, material] of parts) {
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** Give it every frame's length. On a computer that cannot keep up it draws fewer pixels. */
export function keepSmooth(renderer, resize) {
  let slow = 0;
  return dt => {
    slow = dt > 0.023 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow < 20 || renderer.getPixelRatio() <= 1) return;
    slow = 0;
    renderer.setPixelRatio(Math.max(1, renderer.getPixelRatio() - 0.25));
    resize();
  };
}
