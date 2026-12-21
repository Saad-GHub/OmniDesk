// The OmniDesk logo as a solid object. Its four loops are the four apps and the hexagon is
// OmniDesk: scrolling brings one loop forward at a time, then locks them together again.
import {
  AmbientLight, Color, DirectionalLight, ExtrudeGeometry, Group, MathUtils, Mesh, MeshPhysicalMaterial, VSMShadowMap,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, RoomEnvironment, Scene, ShadowMaterial, Shape, WebGLRenderer
} from './vendor/three.js';
import { field } from './page.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const canvas = document.getElementById('scene');

// ---------------------------------------------------------------- shapes, in the logo's own pixels
const CX = 630;
const CY = 632;
const UNIT = 1 / 250;

/** Path helper: `fx`/`fy` mirror the top-left loop into the other three corners. */
function trace(points, fx = 1, fy = 1) {
  const shape = new Shape();
  const X = x => (x - CX) * UNIT * fx;
  const Y = y => (CY - y) * UNIT * fy;
  points.forEach(([x, y, cx, cy], index) => {
    if (index === 0) shape.moveTo(X(x), Y(y));
    else if (cx === undefined) shape.lineTo(X(x), Y(y));
    else shape.quadraticCurveTo(X(cx), Y(cy), X(x), Y(y));
  });
  shape.closePath();
  return shape;
}

// [x, y] is a straight edge, [x, y, cornerX, cornerY] a rounded one.
const LOOP = [
  [562, 475], [562, 325], [487, 250, 562, 250], [327, 250], [252, 325, 252, 250], [252, 484], [327, 559, 252, 559], [477, 559], [477, 552],
  [425, 507], [327, 507], [304, 484, 304, 507], [304, 325], [327, 302, 304, 302], [487, 302], [510, 325, 510, 302], [510, 432]
];
const CORE = [[785, 543], [630, 459], [477, 545], [477, 719], [630, 805], [785, 722], [730, 692], [630, 749], [530, 692], [530, 573], [630, 517], [730, 573]];
const FACET = [[785, 543], [785, 722], [730, 692], [730, 573]];

function start() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = VSMShadowMap; // the only type with a wide, soft edge

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.42;
  const camera = new PerspectiveCamera(28, 1, 0.1, 60);

  scene.add(new AmbientLight('#ffffff', 0.35));
  const sun = new DirectionalLight('#ffffff', 2);
  sun.position.set(-3, 4.5, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 9;
  sun.shadow.blurSamples = 16;
  sun.shadow.bias = -0.0006;
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 24 });
  scene.add(sun);

  // The page itself is the wall behind the logo: it is invisible except for the shadow on it.
  const wall = new Mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ color: '#0b3a52', opacity: 0.3 }));
  wall.position.z = -2.2;
  wall.receiveShadow = true;
  scene.add(wall);

  const solid = { depth: 0.34, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.035, bevelOffset: -0.035, bevelSegments: 5, curveSegments: 20 };
  const paint = color => new MeshPhysicalMaterial({ color: new Color(color), roughness: 0.34, metalness: 0.05, clearcoat: 0.9, clearcoatRoughness: 0.16 });
  function solidMesh(points, material, fx, fy) {
    const geometry = new ExtrudeGeometry(trace(points, fx, fy), solid);
    geometry.translate(0, 0, -solid.depth / 2);
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }

  const logo = new Group();
  scene.add(logo);
  const core = new Group();
  core.add(solidMesh(CORE, paint('#0784bc')), solidMesh(FACET, paint('#ff2f74')));
  logo.add(core);

  // Each loop turns around its own middle, so it sits in a group placed there.
  const loops = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([fx, fy]) => {
    const home = { x: -0.89 * fx, y: 0.91 * fy };
    const mesh = solidMesh(LOOP, paint('#0784bc'), fx, fy);
    mesh.geometry.translate(-home.x, -home.y, 0);
    const holder = new Group();
    holder.add(mesh);
    logo.add(holder);
    return { holder, home, fx, fy, now: { x: home.x, y: home.y, z: 0, rx: 0, ry: 0, rz: 0, s: 1 } };
  });

  // -------------------------------------------------------------- poses for each step
  const whole = { rx: -0.32, ry: -0.5, coreSpin: 0 };
  function loopPose(index, step) {
    const { home, fx, fy } = loops[index];
    if (step === 0 || step === 5) return { x: home.x, y: home.y, z: 0, rx: 0, ry: 0, rz: 0, s: 1 };
    const active = step - 1;
    if (index === active) return { x: home.x * 0.25, y: home.y * 0.2, z: 1.75, rx: 0.25 * fy, ry: 0.55 * fx, rz: 0.12 * fx * fy, s: 1.3 };
    // Loops already used wait locked in place; the ones still to come float further out.
    return index < active
      ? { x: home.x, y: home.y, z: -0.55, rx: 0, ry: 0, rz: 0, s: 1 }
      : { x: home.x * 1.75, y: home.y * 1.7, z: -0.9, rx: 0.9 * fy, ry: -0.8 * fx, rz: 0.7 * fx, s: 0.9 };
  }
  const groupPose = step => ({
    0: whole, 5: { rx: 0, ry: 0, coreSpin: Math.PI * 2 },
    1: { rx: -0.12, ry: 0.28, coreSpin: 0.6 }, 2: { rx: -0.1, ry: -0.35, coreSpin: 2.1 },
    3: { rx: 0.2, ry: 0.3, coreSpin: 3.7 }, 4: { rx: 0.18, ry: -0.35, coreSpin: 5.2 }
  }[step]);
  const mix = (a, b, t) => Object.fromEntries(Object.keys(a).map(key => [key, MathUtils.lerp(a[key], b[key], t)]));

  // -------------------------------------------------------------- scroll position to step number
  const sections = [...document.querySelectorAll('[data-step]')];
  const covers = [...document.querySelectorAll('.solid')];
  let marks = [];
  let narrow = false;
  let hidden = [];
  function measure() {
    marks = sections.map(node => ({ step: Number(node.dataset.step), at: node.offsetTop + node.offsetHeight / 2 - innerHeight / 2 }));
    hidden = covers.map(node => [node.offsetTop, node.offsetTop + node.offsetHeight]);
    narrow = innerWidth <= 820;
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.position.z = narrow ? 18.5 : 11.5;
    // Shift the picture rather than the object, so its perspective stays centred.
    const shiftX = narrow ? 0 : -innerWidth * 0.235;
    const shiftY = narrow ? innerHeight * 0.235 : 0;
    camera.setViewOffset(innerWidth, innerHeight, shiftX, shiftY, innerWidth, innerHeight);
    camera.updateProjectionMatrix();
  }
  function currentStep() {
    for (let i = 0; i < marks.length - 1; i++) {
      if (scrollY < marks[i + 1].at) {
        const t = MathUtils.clamp((scrollY - marks[i].at) / (marks[i + 1].at - marks[i].at), 0, 1);
        return { from: marks[i].step, to: marks[i + 1].step, t: MathUtils.smootherstep(t, 0.18, 0.82) };
      }
    }
    return { from: 5, to: 5, t: 0 };
  }
  const covered = () => hidden[0][0] <= scrollY && scrollY + innerHeight <= hidden[1][1];

  // -------------------------------------------------------------- drawing
  const pointer = { x: 0, y: 0 };
  addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse') { pointer.x = event.clientX / innerWidth - 0.5; pointer.y = event.clientY / innerHeight - 0.5; }
  });
  const pose = { rx: whole.rx, ry: whole.ry, coreSpin: 0, squeeze: 0 };
  let entrance = reduced.matches ? 1 : 0;

  function draw(time, dt) {
    const still = reduced.matches;
    const { from, to, t } = currentStep();
    const ease = (now, goal, speed) => (still ? goal : MathUtils.damp(now, goal, speed, dt));
    entrance = still ? 1 : Math.min(1, entrance + dt / 1.5);
    const arrive = (1 - entrance) ** 3;

    const group = mix(groupPose(from), groupPose(to), t);
    const sway = still ? 0 : 1;
    pose.rx = ease(pose.rx, group.rx + (pointer.y * 0.4 + Math.sin(time * 0.5) * 0.035) * sway, 6);
    pose.ry = ease(pose.ry, group.ry + (pointer.x * 0.6 + Math.cos(time * 0.4) * 0.05) * sway, 6);
    pose.coreSpin = ease(pose.coreSpin, group.coreSpin, 6);
    pose.squeeze = ease(pose.squeeze, still ? 0 : field.pull, 9);
    logo.rotation.set(pose.rx, pose.ry + arrive * 2.2, 0);
    core.rotation.y = pose.coreSpin;
    core.scale.setScalar(1 + pose.squeeze * 0.1);

    loops.forEach((loop, index) => {
      const goal = mix(loopPose(index, from), loopPose(index, to), t);
      for (const key of Object.keys(goal)) loop.now[key] = ease(loop.now[key], goal[key], 7);
      const { x, y, z, rx, ry, rz, s } = loop.now;
      const spread = 1 + arrive * 3.2 - pose.squeeze * 0.09;
      loop.holder.position.set(x * spread, y * spread, z + arrive * (index % 2 ? 3 : -3));
      loop.holder.rotation.set(rx + arrive * 2 * loop.fy, ry, rz + arrive * 1.6 * loop.fx);
      loop.holder.scale.setScalar(s);
    });
    renderer.render(scene, camera);
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!covered()) draw(now / 1000, dt);
  }
  const drawOnce = () => { if (reduced.matches) draw(0, 0); };
  const setMode = () => { renderer.setAnimationLoop(reduced.matches ? null : frame); drawOnce(); };

  // Images and fonts change the height of the page, which moves the steps.
  new ResizeObserver(() => { measure(); drawOnce(); }).observe(document.body);
  addEventListener('resize', () => { measure(); drawOnce(); });
  addEventListener('scroll', drawOnce, { passive: true });
  reduced.addEventListener('change', setMode);
  measure();
  setMode();
}

let renderer = null;
try {
  renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch {
  document.documentElement.classList.add('no-webgl');
}
if (renderer) start();
