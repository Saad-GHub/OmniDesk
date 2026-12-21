// The database server on the setup page. Each step of the guide adds its own part to it.
import { Group, MathUtils, Mesh, PerspectiveCamera, PlaneGeometry, ShadowMaterial, ExtrudeGeometry } from './vendor/three.js';
import { assemble, createRenderer, createScene, disc, keepSmooth, paint, pierced, plate, polygon, thin } from './solids.js';
import { glide, reduced } from './glide.js';

const canvas = document.getElementById('scene');
const tags = [...document.querySelectorAll('.stage-tag')];

function start(renderer) {
  const scene = createScene(renderer);
  const camera = new PerspectiveCamera(28, 1, 0.1, 60);
  const wall = new Mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ color: '#0b3a52', opacity: 0.26 }));
  wall.position.z = -3.4;
  wall.receiveShadow = true;
  scene.add(wall);

  const blue = paint('#0784bc');
  const sky = paint('#4db8e6');
  const deep = paint('#055f88');
  const white = paint('#f7fbfd');
  const ink = paint('#16303c');
  const gold = paint('#f2a90c');

  const world = new Group();
  scene.add(world);

  // -------------------------------------------------------------- the parts
  /** A disc lying flat, its middle at height 0. */
  function slab(radius, height, material) {
    const geometry = new ExtrudeGeometry(disc(0, 0, radius), { depth: height - 0.1, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelOffset: -0.05, bevelSegments: 5, curveSegments: 48 });
    geometry.translate(0, 0, -(height - 0.1) / 2);
    geometry.rotateX(-Math.PI / 2);
    return [geometry, material];
  }
  const flat = ([geometry, material]) => [geometry.rotateX(-Math.PI / 2), material];

  const layers = [blue, blue, sky].map(material => assemble([slab(1.05, 0.52, material)]));
  // The connection: a ring around the server, and its three lamps.
  const ring = assemble([flat([thin(pierced(disc(0, 0, 1.42), disc(0, 0, 1.24)), 0.09, -0.045, 56), white])]);
  const lamps = [0, 1, 2].map(() => assemble([[thin(disc(0, 0, 0.055), 0.03), white]]));
  // The three tables, as sheets with rows on them.
  const sheets = [0, 1, 2].map(() => assemble([
    flat([thin(plate(1.02, 0.62, 0.08), 0.05), white]),
    flat([thin(plate(0.9, 0.09, 0.03), 0.02, 0.07).translate(0, 0.42, 0), deep]),
    ...[0.16, -0.08, -0.32].map(y => flat([thin(plate(0.9, 0.035, 0.02), 0.015, 0.07).translate(0, y, 0), sky]))
  ]));
  const key = assemble([
    [thin(pierced(disc(0, 0, 0.34), disc(0, 0, 0.17)), 0.12, -0.06), gold],
    [thin(plate(0.42, 0.065, 0.03), 0.12, -0.06).translate(0.72, 0, 0), gold],
    [thin(polygon([0.82, -0.04], [0.82, -0.25], [0.93, -0.25], [0.93, -0.04]), 0.12, -0.06), gold],
    [thin(polygon([1.0, -0.04], [1.0, -0.2], [1.1, -0.2], [1.1, -0.04]), 0.12, -0.06), gold]
  ]);
  const paper = assemble([
    [thin(plate(0.42, 0.54, 0.05), 0.05), white],
    ...[0.32, 0.12, -0.08, -0.28].map((y, i) => [thin(plate([0.28, 0.2, 0.3, 0.16][i], 0.03, 0.02), 0.02, 0.07).translate([-0.02, -0.1, 0, -0.14][i], y, 0), i % 2 ? sky : deep])
  ]);
  const badge = assemble([
    [thin(plate(0.34, 0.42, 0.1), 0.08), white],
    [thin(disc(0, 0.13, 0.13), 0.04, 0.1), deep],
    [thin(polygon([-0.21, -0.27], [0.21, -0.27], [0.18, -0.13], [0.08, -0.06], [-0.08, -0.06], [-0.18, -0.13]), 0.04, 0.1), deep]
  ]);
  const star = assemble([[thin(polygon(...Array.from({ length: 10 }, (_, i) => {
    const angle = Math.PI / 2 + (i * Math.PI) / 5;
    const radius = i % 2 ? 0.09 : 0.2;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  })), 0.07), gold]]);
  const screens = [0, 1, 2, 3].map(() => assemble([
    [thin(plate(0.6, 0.39, 0.06), 0.07, -0.035), ink],
    [thin(plate(0.52, 0.31, 0.03), 0.01, 0.045), white],
    [thin(plate(0.2, 0.13, 0.03), 0.01, 0.075), blue],
    [thin(polygon([-0.1, -0.36], [0.1, -0.36], [0.15, -0.6], [-0.15, -0.6]), 0.05, -0.03), ink],
    [thin(plate(0.27, 0.03, 0.02), 0.2, -0.1).translate(0, -0.61, 0), ink]
  ]));
  const DOTS = 5; // on the way between a computer and the server
  const dots = screens.flatMap((_, screen) => Array.from({ length: DOTS }, (_, i) => ({ node: assemble([[thin(disc(0, 0, 0.05), 0.05, -0.025), deep]]), screen, i })));
  const copies = [0, 1, 2].map(() => assemble([slab(0.62, 0.3, white)]));
  for (const node of [...layers, ring, ...lamps, ...sheets, key, paper, badge, star, ...screens, ...dots.map(d => d.node), ...copies]) world.add(node);

  // -------------------------------------------------------------- where every part is at a step
  const GONE = 0.001;
  const pose = (x, y, z, s = 1, rx = 0, ry = 0, rz = 0) => ({ x, y, z, s, rx, ry, rz });
  /** Four computers around the server, turning slowly. */
  function seat(index, time) {
    const angle = Math.PI / 4 + (index * Math.PI) / 2 + time * 0.12;
    return pose(Math.cos(angle) * 2.15, -0.35 + Math.sin(angle * 2) * 0.12, Math.sin(angle) * 1.7, 0.86, 0, Math.cos(angle) * -0.35, 0);
  }

  /** `t` is time. The order here is the order of the parts in `actors`. */
  function arrange(step, t) {
    const office = step === 0 || step === 7;
    const open = step === 3;
    const aside = step === 5 || step === 6; // the server makes room for one computer
    const sx = aside ? 0.85 : step === 8 ? -0.75 : 0;
    const gap = open ? 0.98 : 0.6;
    const hover = Math.sin(t * 0.9) * 0.05;
    const all = [];
    // Before step 1 lands them, nothing has been installed: the opening picture shows the finished office.
    layers.forEach((_, i) => all.push(pose(sx, (i - 1) * gap + hover, 0)));
    all.push(step >= 2 || office ? pose(sx, (open ? -1.62 : -1.0) + hover, 0) : pose(0, -4, 0, GONE));
    lamps.forEach((_, i) => {
      const on = step >= 2 || office;
      const pulse = step === 2 ? 1.5 + Math.sin(t * 4 - i * 1.1) * 0.5 : 1;
      all.push(pose(sx + 0.62 - i * 0.17, -gap + hover - 0.02, 0.83 + i * 0.07, on ? pulse : GONE, 0, 0.55 - i * 0.18));
    });
    sheets.forEach((_, i) => all.push(open
      ? pose(Math.sin(t * 0.7 + i * 1.3) * 0.12, (i - 1) * gap - 0.44 + hover, 0.62, 1, 0, (i - 1) * 0.12)
      : pose(sx, (i - 1) * gap - (i ? 0.3 : 0) + hover, 0, 0.5)));
    all.push(step === 4 ? pose(-0.62 + Math.sin(t * 0.8) * 0.06, 0.05 + hover, 1.75, 1.25, Math.sin(t * 0.8) * 0.5, -0.25, 0) : pose(-3.4, 0.6, 2.4, GONE, 2, 0, 1));
    all.push(step === 5 ? pose(-0.95, 1.0 + hover * 1.6, 1.0, 1.15, 0, 0.3, 0.06) : pose(-1.1, -0.1, 0.9, GONE));
    all.push(step === 6 ? pose(-1.05, 1.02 + hover * 1.6, 0.9, 1.15, 0, 0.35 + Math.sin(t * 0.7) * 0.25, 0) : pose(-1.1, -0.1, 0.9, GONE));
    all.push(step === 6 ? pose(-0.62, 1.5 + hover * 1.6, 1.15, 1, 0, 0.3 + Math.sin(t * 0.7) * 0.25, Math.sin(t) * 0.15) : pose(-1.1, -0.1, 0.9, GONE, 0, 0, 3));
    screens.forEach((_, i) => {
      if (office) all.push(seat(i, t));
      else if (aside && i === 0) all.push(pose(-1.1, -0.32, 0.75, 1.3, 0, 0.4));
      else all.push(pose(seat(i, 0).x * 2.2, -0.4, seat(i, 0).z * 1.2, GONE));
    });
    dots.forEach(({ screen, i }) => {
      const from = office ? seat(screen, t) : pose(-1.1, -0.32, 0.75);
      const on = office || (aside && screen === 0);
      const way = (i / DOTS + t * 0.22) % 1;
      all.push(pose(MathUtils.lerp(from.x, sx, way), -0.55 + Math.sin(way * Math.PI) * 0.28, MathUtils.lerp(from.z, 0, way), on ? Math.sin(way * Math.PI) + GONE : GONE));
    });
    copies.forEach((_, i) => all.push(step === 8
      ? pose(1.15, (i - 1) * 0.37 + Math.sin(t * 0.9 + 1) * 0.08, 0.7)
      : pose(sx, (i - 1) * 0.37, 0, GONE)));
    return all;
  }
  const actors = [...layers, ring, ...lamps, ...sheets, key, paper, badge, star, ...screens, ...dots.map(d => d.node), ...copies];
  const quick = new Set(dots.map(d => d.node)); // these already move all the time, so they must not lag behind
  const turns = { 0: [0.3, 0.35], 1: [0.34, -0.3], 2: [0.3, 0.45], 3: [0.42, -0.42], 4: [0.26, 0.3], 5: [0.24, 0.12], 6: [0.24, 0.12], 7: [0.42, -0.2], 8: [0.28, 0.12] };

  // -------------------------------------------------------------- size and scroll
  const sections = [...document.querySelectorAll('[data-step]')];
  let marks = [];
  function measure() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    marks = sections.map(node => ({ step: Number(node.dataset.step), top: node.getBoundingClientRect().top + scrollY }));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Far enough away for the ring of computers to fit both ways.
    camera.position.z = Math.max(10.5, 12.4 / Math.max(0.6, camera.aspect));
    camera.updateProjectionMatrix();
  }
  /** The last step whose top has passed the middle of the window. */
  function currentStep() {
    let step = 0;
    for (const mark of marks) if (glide.y + innerHeight * 0.58 >= mark.top) step = mark.step;
    return step;
  }

  // -------------------------------------------------------------- drawing
  const pointer = { x: 0, y: 0 };
  addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse') { pointer.x = event.clientX / innerWidth - 0.5; pointer.y = event.clientY / innerHeight - 0.5; }
  });
  const now = arrange(0, 0).map(goal => ({ ...goal, y: goal.y + (reduced.matches ? 0 : 5), speed: { x: 0, y: 0, z: 0, s: 0, rx: 0, ry: 0, rz: 0 } }));
  const turn = { x: 0.3, y: reduced.matches ? 0.35 : -1.6 };
  let shown = -1;

  function draw(time, dt) {
    const still = reduced.matches;
    const step = currentStep();
    if (step !== shown) {
      shown = step;
      // The layers fall in one after another when the guide starts.
      if (step === 1 && !still) layers.forEach((_, i) => { now[i].y = 3 + i * 1.6; now[i].speed.y = 0; });
      tags.forEach(tag => tag.classList.toggle('on', step === 3));
    }
    arrange(step, time).forEach((goal, index) => {
      const part = now[index];
      const node = actors[index];
      for (const name of Object.keys(goal)) {
        if (still || quick.has(node)) { part[name] = goal[name]; continue; }
        // A spring just short of critical: it starts gently and settles with almost no bounce.
        const stiff = 46 - (index % 5) * 4;
        part.speed[name] += ((goal[name] - part[name]) * stiff - part.speed[name] * 11.5) * dt;
        part[name] += part.speed[name] * dt;
      }
      node.position.set(part.x, part.y, part.z);
      node.rotation.set(part.rx, part.ry, part.rz);
      node.scale.setScalar(Math.max(GONE, part.s));
      node.visible = part.s > 0.01;
    });
    const [rx, ry] = turns[step];
    const ease = (from, to) => (still ? to : MathUtils.damp(from, to, 4, dt));
    turn.x = ease(turn.x, rx + (still ? 0 : pointer.y * 0.25));
    turn.y = ease(turn.y, ry + (still ? 0 : pointer.x * 0.5 + Math.sin(time * 0.35) * 0.06));
    world.rotation.set(turn.x, turn.y, 0);
    renderer.render(scene, camera);

    // Names beside the tables, drawn as text so they stay sharp.
    if (step === 3) {
      tags.forEach((tag, i) => {
        const spot = sheets[i].position.clone();
        spot.x -= 1.05;
        spot.applyMatrix4(world.matrixWorld).project(camera);
        tag.style.transform = `translate(${((spot.x + 1) / 2 * canvas.clientWidth).toFixed(1)}px, ${(canvas.offsetTop + (1 - spot.y) / 2 * canvas.clientHeight).toFixed(1)}px) translate(-100%, -50%)`;
      });
    }
  }

  const guard = keepSmooth(renderer, measure);
  let last = performance.now();
  function frame(time) {
    const real = (time - last) / 1000;
    last = time;
    if (scrollY > (marks.at(-1)?.top ?? 0) + innerHeight * 2) return; // the picture has left the window
    guard(real);
    draw(time / 1000, Math.min(0.033, real));
  }
  const drawOnce = () => { if (reduced.matches) draw(0, 0); };
  const setMode = () => { renderer.setAnimationLoop(reduced.matches ? null : frame); drawOnce(); };
  new ResizeObserver(() => { measure(); drawOnce(); }).observe(document.body);
  addEventListener('resize', () => { measure(); drawOnce(); });
  addEventListener('scroll', drawOnce, { passive: true });
  reduced.addEventListener('change', setMode);
  measure();
  setMode();
}

const renderer = createRenderer(canvas);
if (renderer) start(renderer);
