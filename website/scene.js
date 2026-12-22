// The OmniDesk logo as a solid object. Its four loops are the four apps and the hexagon is
// OmniDesk: scrolling brings one loop forward at a time as a frame for that step's card (page.js),
// then locks them together again. Small envelopes, people, ticks and speech bubbles circle around it.
import { ExtrudeGeometry, Group, MathUtils, Mesh, PerspectiveCamera, PlaneGeometry, ShadowMaterial, Shape } from './vendor/three.js';
import { assemble, createRenderer, createScene, disc, keepSmooth, paint, plate, polygon, thin } from './solids.js';
import { glide, reduced } from './glide.js';
import { field } from './page.js';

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

// The small things around the logo, one kind for each app: [plates, shapes raised on top of them].
const SMALL = [
  [[plate(0.3, 0.2, 0.05)], [polygon([-0.27, 0.15], [-0.27, 0.085], [0, -0.135], [0.27, 0.085], [0.27, 0.15], [0, -0.07])]],
  [[plate(0.21, 0.26, 0.07)], [disc(0, 0.08, 0.085), polygon([-0.13, -0.17], [0.13, -0.17], [0.11, -0.08], [0.05, -0.04], [-0.05, -0.04], [-0.11, -0.08])]],
  [[plate(0.23, 0.23, 0.08)], [polygon([-0.14, 0.01], [-0.035, -0.095], [0.15, 0.09], [0.105, 0.135], [-0.035, -0.005], [-0.095, 0.055])]],
  [[plate(0.29, 0.19, 0.12), polygon([-0.2, -0.1], [-0.2, -0.32], [0.02, -0.15])], [disc(-0.13, 0, 0.04), disc(0, 0, 0.04), disc(0.13, 0, 0.04)]]
];

function start(renderer) {
  const scene = createScene(renderer);
  const camera = new PerspectiveCamera(28, 1, 0.1, 60);

  // The page itself is the wall behind the logo: it is invisible except for the shadow on it.
  const wall = new Mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ color: '#0b3a52', opacity: 0.3 }));
  wall.position.z = -2.2;
  wall.receiveShadow = true;
  scene.add(wall);

  const solid = { depth: 0.34, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.035, bevelOffset: -0.035, bevelSegments: 5, curveSegments: 20 };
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

  // -------------------------------------------------------------- small things
  const white = paint('#f7fbfd');
  const dark = paint('#055f88');
  const kinds = SMALL.map(([base, raised]) => [...base.map(s => [thin(s, 0.07, -0.035), white]), ...raised.map(s => [thin(s, 0.03, 0.045), dark])]);
  const EACH = 6;
  const crowd = new Group();
  scene.add(crowd);
  const small = Array.from({ length: SMALL.length * EACH }, (_, index) => {
    const kind = index % SMALL.length;
    const node = assemble(kinds[kind]);
    crowd.add(node);
    const chance = n => { const v = Math.sin(index * 127.1 + n * 311.7) * 43758.5; return v - Math.floor(v); };
    return { node, kind, slot: Math.floor(index / SMALL.length), turn: (index / (SMALL.length * EACH)) * Math.PI * 2, a: chance(1), b: chance(2), c: chance(3), now: null };
  });
  /** Where a small thing wants to be at a step. `time` keeps it drifting. */
  function smallPose({ kind, slot, turn, a, b, c }, step, time) {
    if (step === 0 || step === 5) {
      const angle = turn + time * (step ? 0.3 : 0.1);
      const radius = 2.35 + a * 0.95;
      return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius * 0.86 + Math.sin(time * 0.7 + b * 9) * 0.09, z: Math.sin(angle * 2 + b * 6) * 1.1, s: 0.75 + c * 0.75 };
    }
    if (kind === step - 1) {
      const angle = (slot / EACH) * Math.PI * 2 + time * 0.16 + step;
      return { x: Math.cos(angle) * 2.05, y: Math.sin(angle) * 1.95, z: 0.5 + Math.sin(angle + time * 0.5) * 0.7, s: 1.15 + c * 0.45 };
    }
    // Not needed in this step: it shrinks away where it is and sinks back, instead of flying across the text.
    return { x: Math.cos(turn) * 2.2, y: Math.sin(turn) * 1.9, z: -1.2, s: 0.001 };
  }

  // -------------------------------------------------------------- poses for each step
  const FRAME = 3; // how far a loop grows to hold a card
  const whole = { rx: -0.32, ry: -0.5, coreSpin: 0, coreSize: 1 };
  function loopPose(index, step) {
    const { home, fx, fy } = loops[index];
    if (step === 0 || step === 5) return { x: home.x, y: home.y, z: 0, rx: 0, ry: 0, rz: 0, s: 1 };
    const active = step - 1;
    if (index === active) return { x: 0, y: 0, z: 0.2, rx: 0, ry: 0, rz: 0, s: FRAME };
    // The others fold back into the distance behind the active one, so nothing sweeps over the text.
    return { x: home.x * 0.6, y: home.y * 0.6, z: -1.4, rx: 0.35 * fy, ry: -0.35 * fx, rz: 0, s: 0.001 };
  }
  const groupPose = step => ({
    0: whole, 5: { rx: 0, ry: 0, coreSpin: Math.PI * 2, coreSize: 1 },
    1: { rx: -0.05, ry: 0.16, coreSpin: 1.5, coreSize: 0 }, 2: { rx: -0.05, ry: -0.16, coreSpin: 3, coreSize: 0 },
    3: { rx: 0.06, ry: 0.16, coreSpin: 4, coreSize: 0 }, 4: { rx: 0.06, ry: -0.16, coreSpin: 5, coreSize: 0 }
  }[step]);
  const mix = (a, b, t) => Object.fromEntries(Object.keys(a).map(key => [key, MathUtils.lerp(a[key], b[key], t)]));

  // -------------------------------------------------------------- scroll position to step number
  const sections = [...document.querySelectorAll('[data-step]')];
  const covers = [...document.querySelectorAll('.solid')];
  let marks = [];
  let narrow = false;
  let hidden = [];
  function measure() {
    // A step holds from the moment its section fills the window until that section starts to leave.
    marks = sections.map(node => ({ step: Number(node.dataset.step), from: node.offsetTop, until: node.offsetTop + node.offsetHeight - innerHeight }));
    hidden = covers.filter(node => !node.classList.contains('foot')).map(node => [node.offsetTop, node.offsetTop + node.offsetHeight]);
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
      if (glide.y < marks[i + 1].from) {
        const t = MathUtils.clamp((glide.y - marks[i].until) / (marks[i + 1].from - marks[i].until), 0, 1);
        return { from: marks[i].step, to: marks[i + 1].step, t: MathUtils.smootherstep(t, 0.05, 0.95) };
      }
    }
    return { from: 5, to: 5, t: 0 };
  }
  const covered = () => hidden[0][0] <= scrollY && scrollY + innerHeight <= hidden.at(-1)[1];

  // -------------------------------------------------------------- drawing
  const pointer = { x: 0, y: 0 };
  addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse') { pointer.x = event.clientX / innerWidth - 0.5; pointer.y = event.clientY / innerHeight - 0.5; }
  });
  const pose = { rx: whole.rx, ry: whole.ry, coreSpin: 0, coreSize: 1, squeeze: 0 };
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
    // On a phone the cards sit lower than the logo does on the first screen.
    const drop = narrow ? (1 - group.coreSize) * -0.8 : 0;
    logo.position.y = crowd.position.y = drop;
    logo.rotation.set(pose.rx, pose.ry + arrive * 2.2, 0);
    core.rotation.y = pose.coreSpin;
    pose.coreSize = ease(pose.coreSize, group.coreSize, 7);
    core.scale.setScalar(Math.max(0.001, pose.coreSize) * (1 + pose.squeeze * 0.1));

    loops.forEach((loop, index) => {
      const goal = mix(loopPose(index, from), loopPose(index, to), t);
      for (const key of Object.keys(goal)) loop.now[key] = ease(loop.now[key], goal[key], 10);
      const { x, y, z, rx, ry, rz, s } = loop.now;
      const spread = 1 + arrive * 3.2 - pose.squeeze * 0.09;
      loop.holder.position.set(x * spread, y * spread, z + arrive * (index % 2 ? 3 : -3));
      loop.holder.rotation.set(rx + arrive * 2 * loop.fy, ry, rz + arrive * 1.6 * loop.fx);
      loop.holder.scale.setScalar(s);
    });

    // Near the download button the whole crowd closes in on the logo.
    const reach = (narrow ? 0.78 : 1) * (1 - pose.squeeze * 0.22) * (1 + arrive * 2.5);
    crowd.rotation.set(pose.rx * 0.6, pose.ry * 0.6 + arrive, 0);
    for (const item of small) {
      const goal = mix(smallPose(item, from, time), smallPose(item, to, time), t);
      item.now ??= { ...goal };
      for (const key of Object.keys(goal)) item.now[key] = ease(item.now[key], goal[key], 3.2 + item.a * 3);
      item.node.position.set(item.now.x * reach, item.now.y * reach, item.now.z);
      item.node.scale.setScalar(item.now.s);
      item.node.rotation.set(Math.sin(time * 0.6 + item.b * 9) * 0.35, Math.sin(time * 0.45 + item.a * 9) * 0.55, Math.sin(time * 0.35 + item.c * 9) * 0.3);
    }
    renderer.render(scene, camera);
  }

  const guard = keepSmooth(renderer, measure);
  let last = performance.now();
  function frame(now) {
    const real = (now - last) / 1000;
    last = now;
    if (covered()) return;
    guard(real);
    draw(now / 1000, Math.min(0.05, real));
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

const renderer = createRenderer(canvas);
if (renderer) start(renderer);
