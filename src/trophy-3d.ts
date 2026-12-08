/**
 * A trophy's showcase, on its page in My World (world-view.ts): a white room
 * with a tapestry hanging from the ceiling and running out along the floor as a
 * carpet, and the ring (its achievement's coin floating inside) turning slowly
 * above it. Drag to spin it; pinch to zoom. Loaded only when a trophy page opens (three.js is big).
 *
 * The tapestries are the owner's colour backgrounds (MapRinger Landing.ai, the
 * last two artboards): public/trophies/drapes/<tier>.webp, one per ring metal.
 * Models come from Blender (art/trophies/build.py, "lite" mode):
 * public/trophies/3d/ring-<tier>.glb, and coin-<coin>.glb once per achievement,
 * struck here in the ring's metal. Draco-compressed (public/trophies/draco).
 */
import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { RingMetal } from "./trophies";

const BASE = `${import.meta.env.BASE_URL}trophies/`;
const draco = new DRACOLoader().setDecoderPath(`${BASE}draco/`);
const loader = new GLTFLoader().setDRACOLoader(draco);
const cached = new Map<string, Promise<unknown>>();
function once<T>(url: string, make: () => Promise<T>): Promise<T> {
  let p = cached.get(url) as Promise<T> | undefined;
  if (!p) {
    p = make();
    p.catch(() => cached.delete(url));
    cached.set(url, p);
  }
  return p;
}
const loadModel = (url: string) => once<GLTF>(url, () => loader.loadAsync(url));
const loadTexture = (url: string) =>
  once<THREE.Texture>(url, async () => {
    const t = await new THREE.TextureLoader().loadAsync(url);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  });

/** Each ring's tapestry (the owner's backgrounds, one per ring, the special rings' on its own artboard). */
const DRAPE: Record<RingMetal, string> = { bronze: "bronze", silver: "silver", gold: "gold", diamond: "diamond", special: "special" };
const DRAPE_ASPECT = 600 / 1375; // width / height of the tapestry images
/**
 * How each tapestry hangs: its width, and how far down the artwork it turns onto the floor (where that
 * isn't the default). The bronze artwork's colour is all in its lower half, so it hangs from higher up (out
 * of view) and turns later, keeping the top of its coloured arc upright (the special rings' too); it's wider so the carpet still
 * reaches under the ring.
 */
interface Hang { width: number; bendAt?: number }
const HANG: Record<string, Hang> = { special: { width: 5.2, bendAt: 0.62 } }; // (bronze's artwork now has its colour where the others do: it hangs as they do)
const hangOf = (drape: string): Hang => HANG[drape] ?? { width: DRAPE_W };

/** The coin's metal on each tier (as the Blender materials; the diamond tier is platinum with frosted crystal lines). */
function coinMaterial(tier: RingMetal, frosted: boolean): THREE.Material {
  if (tier === "diamond")
    return frosted
      ? new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.5, transmission: 1, ior: 2.42, thickness: 0.03 })
      : new THREE.MeshStandardMaterial({ color: 0xe8e6e2, metalness: 1, roughness: 0.14 }); // platinum, the device frosted crystal
  const tint = { bronze: [0xc98552, 0.28], silver: [0xf4f0ea, 0.07], gold: [0xf2bf52, 0.2], special: [0xf4bcae, 0.18] }[tier];
  return new THREE.MeshStandardMaterial({ color: tint[0], metalness: 1, roughness: frosted ? 0.55 : tint[1] });
}

// the room, in units of the ring's radius (the ring turns about the origin)
const FLOOR = -1.3;
const CEILING = 2.3;
const WALL = -2.45;
const DRAPE_W = 4.4;
const BEND = 0.32; // the radius where the tapestry turns from wall to floor

/**
 * The tapestry: hanging from the ceiling just off the back wall, in soft folds,
 * turning onto the floor and running forward as a carpet. Its length is set by
 * the image's shape, so the artwork isn't stretched.
 */
/** Where a tapestry hangs from (above the room's ceiling when it hangs longer than the room is tall). */
function topOf(h: Hang): number {
  if (!h.bendAt) return CEILING;
  return Math.max(CEILING, (h.width / DRAPE_ASPECT) * h.bendAt + FLOOR + 0.014 + BEND);
}

function drapeGeometry(h: Hang): THREE.BufferGeometry {
  const W = h.width, L = W / DRAPE_ASPECT, TOP = topOf(h);
  const zw = WALL + 0.12;
  const drop = TOP - (FLOOR + 0.014 + BEND); // the hanging part
  const arc = (Math.PI / 2) * BEND;
  // the carpet runs on past the artwork's end (its last row of colour carried on) out of view, so no
  // tapestry's carpet stops short in front of you (the special rings' hangs longer, leaving less carpet)
  const END = L + 8;
  const sList: number[] = [];
  for (let v = 0; v < L; ) {
    sList.push(v);
    v += v > drop - 1.6 && v < drop + arc + 1.2 ? 0.02 : 0.05; // finer through the bend
  }
  sList.push(L, L + 1, L + 3, END);
  const ns = sList.length - 1;
  const nx = 64;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const smooth = (e0: number, e1: number, v: number) => { const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const lift = FLOOR + 0.014;
  for (const s of sList) {
    // where the cloth runs (y, z), and which way its front faces (ny, nz): forward while it hangs, turning
    // round the bend's centre to face up on the floor
    let y: number, z: number, ny: number, nz: number;
    if (s <= drop) {
      y = TOP - s; z = zw; ny = 0; nz = 1;
    } else if (s <= drop + arc) {
      const a = Math.PI + (s - drop) / BEND;
      y = lift + BEND + BEND * Math.sin(a); z = zw + BEND + BEND * Math.cos(a);
      ny = -Math.sin(a); nz = -Math.cos(a);
    } else {
      y = lift; z = zw + BEND + (s - drop - arc); ny = 1; nz = 0;
    }
    // folds: gathered near the top, fuller lower down, easing out smoothly before the bend (folds pushed
    // through a curve bunch up into a crease); the carpet gets a faint ripple that eases in after it
    const fade = 1 - smooth(drop - 1.0, drop + arc * 0.35, s);
    const ripple = smooth(drop + arc * 0.6, drop + arc + 0.5, s);
    const amp = (0.25 + 0.75 * Math.min(1, s / 1.2)) * fade;
    for (let i = 0; i <= nx; i++) {
      const u = i / nx, x = (u - 0.5) * W;
      const fold = Math.sin(u * Math.PI * 2 * 4.5 + 0.6) * 0.07 + Math.sin(u * Math.PI * 2 * 9.2 + 1.7) * 0.022 + Math.sin(u * Math.PI * 2 * 17 + 0.3) * 0.006;
      const off = fold * amp + ripple * 0.005 * (1 + Math.sin(u * Math.PI * 2 * 3 + s * 2)); // (the ripple only ever rises)
      pos.push(x, y + ny * off, z + nz * off);
      uv.push(u, 1 - s / L); // (past the end the artwork's clamped to its last row; the weave carries on)
    }
  }
  for (let j = 0; j < ns; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * A woven cloth surface for the tapestry (a twill of fine threads), used as its bump and roughness, so the
 * light picks out the weave without changing the artwork's colours.
 */
let weave: THREE.CanvasTexture | null = null;
function weaveTexture(): THREE.CanvasTexture {
  if (weave) return weave;
  const N = 256, cells = 16, cs = N / cells;
  const cv = document.createElement("canvas");
  cv.width = cv.height = N;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#3a3a3a";
  g.fillRect(0, 0, N, N);
  for (let r = 0; r < cells; r++)
    for (let c = 0; c < cells; c++) {
      // twill: the weft passes over two warps, under one, stepping one along each row
      const overWeft = (c + r) % 3 !== 0;
      const x = c * cs, y = r * cs;
      const grad = overWeft ? g.createLinearGradient(x, y, x, y + cs) : g.createLinearGradient(x, y, x + cs, y);
      grad.addColorStop(0, "#5a5a5a"); grad.addColorStop(0.5, "#e8e8e8"); grad.addColorStop(1, "#5a5a5a");
      g.fillStyle = grad;
      g.beginPath();
      g.roundRect(x + 0.6, y + 0.6, cs - 1.2, cs - 1.2, cs * 0.35);
      g.fill();
    }
  // a little unevenness in the thread
  const img = g.getImageData(0, 0, N, N);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 26;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  weave = new THREE.CanvasTexture(cv);
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
  weave.repeat.set(26, 26 / DRAPE_ASPECT);
  weave.anisotropy = 4;
  return weave;
}

function room(drape: THREE.Texture, hang: Hang): THREE.Group {
  const top = topOf(hang);
  const g = new THREE.Group();
  // (the room only faintly takes the reflected light: that capture is for the ring's metal)
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f2ee, roughness: 0.92, envMapIntensity: 0.25 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), white);
  floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR; floor.receiveShadow = true;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(40, 8), white);
  wall.position.set(0, FLOOR + 4, WALL); wall.receiveShadow = true;
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), white);
  ceiling.rotation.x = Math.PI / 2; ceiling.position.y = top; // (a taller room where the tapestry hangs longer)
  const cloth = new THREE.Mesh(
    drapeGeometry(hang),
    // the artwork's own colours carry it (emissive), the light only shades its folds and weave, so the
    // room's bright light doesn't wash it out
    new THREE.MeshPhysicalMaterial({
      map: drape, color: new THREE.Color(0.58, 0.58, 0.58), emissive: new THREE.Color(0xffffff), emissiveMap: drape, emissiveIntensity: 0.4, envMapIntensity: 0.25,
      roughness: 0.95, roughnessMap: weaveTexture(), bumpMap: weaveTexture(), bumpScale: 2.2,
      sheen: 0.5, sheenRoughness: 0.55, sheenColor: new THREE.Color(0xffffff), side: THREE.DoubleSide,
    }),
  );
  cloth.receiveShadow = true;
  cloth.name = "cloth";
  // a thin rail it hangs from
  const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, hang.width + 0.2, 16), new THREE.MeshStandardMaterial({ color: 0xdedad3, roughness: 0.4, metalness: 0.2 }));
  rail.rotation.z = Math.PI / 2; rail.position.set(0, top - 0.04, WALL + 0.12);
  g.add(floor, wall, ceiling, cloth, rail);
  return g;
}

/** The celebration's light, tinted to suit each ring's tapestry (light yellow, light blue, soft peach…). */
const LIGHT_TINT: Record<RingMetal, number> = { bronze: 0xffdcc4, silver: 0xd8e8ff, gold: 0xfff0bc, diamond: 0xeedcff, special: 0xffd8d0 };

/** A trophy not earned yet: its coin dark and dull, a shadow of what it'll be. */
const SHADOW_COIN = new THREE.MeshStandardMaterial({ color: 0x55545a, metalness: 0.35, roughness: 0.75 });

/**
 * The celebration's dazzling light, as real 3D in the scene: soft cones of light bursting out from the
 * ring in every direction (each brightest along its middle and near the ring, fading out along its length,
 * added onto whatever's behind), and a soft glowing core. They turn with the ring; the timeline grows them
 * and fades them (`setLight`).
 */
function makeLight(tint: THREE.Color): {
  group: THREE.Group;
  back: THREE.Group;
  setLight: (a: number, reach?: number) => void;
  place: (centre: THREE.Vector3, from: THREE.Vector3, ringRadius: number) => void;
} {
  const beamMat = new THREE.ShaderMaterial({
    uniforms: { uI: { value: 0 }, uTint: { value: tint } },
    vertexShader: `
      uniform float uI;
      varying float vT; varying vec3 vN; varying vec3 vV;
      void main() {
        vT = -position.y;                       // 0 at the ring, 1 at the beam's far end
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uI; uniform vec3 uTint;
      varying float vT; varying vec3 vN; varying vec3 vV;
      void main() {
        float core = pow(abs(dot(normalize(vN), normalize(vV))), 2.2);   // brightest along the beam's middle
        float along = pow(1.0 - clamp(vT, 0.0, 1.0), 1.7) * smoothstep(0.0, 0.06, vT);
        vec3 col = mix(mix(vec3(1.0), uTint, 0.6), uTint * 0.95, vT);   // near white at the ring, tinted outwards
        gl_FragColor = vec4(col * core * along * uI, 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    // (over the ring and coin evenly, like rays reaching the camera: depth-tested, the turning metal hid
    // them on its near half and was washed over on its far half, one half and then the other)
    depthTest: false,
    side: THREE.DoubleSide,
  });
  const group = new THREE.Group();
  const beams: THREE.Mesh[] = [];
  const N = 22;
  for (let i = 0; i < N; i++) {
    // mostly out across the ring's face (the ring faces +z), some tipped towards or away from you
    const ang = (i / N) * Math.PI * 2 + Math.sin(i * 12.9) * 0.18;
    const tipZ = Math.sin(i * 7.3) * 0.55;
    const dir = new THREE.Vector3(Math.cos(ang), Math.sin(ang), tipZ).normalize();
    const len = 1.7 + ((i * 37) % 11) / 10 * 1.3; // (not too far: a glow round the ring, not a starburst)
    const width = 0.09 + ((i * 53) % 7) / 7 * 0.16;
    const g = new THREE.ConeGeometry(width, 1, 24, 1, true);
    g.translate(0, -0.5, 0); // the tip at the ring, the cone running down -y (unit length: scaled below)
    const m = new THREE.Mesh(g, beamMat);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    m.userData.len = len;
    m.renderOrder = 10;
    beams.push(m);
    group.add(m);
  }
  // the glowing core, organic: wisps of light of uneven length and brightness round a hot centre (no clean
  // circle), two layers turning against each other, set inside the ring so the metal hides part of it and it
  // shines out through the gaps
  const wisps = (seed: number) => {
    const n = 256, cv = document.createElement("canvas");
    cv.width = cv.height = n;
    const g = cv.getContext("2d")!;
    g.translate(n / 2, n / 2);
    g.globalCompositeOperation = "lighter";
    const rnd = (k: number) => (Math.sin(k * 127.1 + seed * 311.7) * 43758.5453) % 1;
    for (let i = 0; i < 90; i++) {
      const ang = Math.abs(rnd(i)) * Math.PI * 2, len = n * (0.16 + Math.abs(rnd(i + 50)) * 0.34), w = 3 + Math.abs(rnd(i + 99)) * 10;
      const lin = g.createLinearGradient(0, 0, Math.cos(ang) * len, Math.sin(ang) * len);
      lin.addColorStop(0, `rgba(255,248,230,${0.12 + Math.abs(rnd(i + 7)) * 0.18})`);
      lin.addColorStop(1, "rgba(255,230,180,0)");
      g.strokeStyle = lin;
      g.lineWidth = w;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(0, 0);
      g.quadraticCurveTo(Math.cos(ang + 0.15) * len * 0.5, Math.sin(ang + 0.15) * len * 0.5, Math.cos(ang) * len, Math.sin(ang) * len);
      g.stroke();
    }
    const r = g.createRadialGradient(0, 0, 0, 0, 0, n * 0.22);
    r.addColorStop(0, "rgba(255,255,255,0.95)");
    r.addColorStop(0.5, "rgba(255,246,222,0.35)");
    r.addColorStop(1, "rgba(255,236,196,0)");
    g.fillStyle = r;
    g.fillRect(-n / 2, -n / 2, n, n);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  // Two layers: the main glow always just behind the ring as you see it (depth-tested: the whole ring stands
  // against it, the light pouring through its middle and round its edge; at the centre it would cover one
  // half of the turning ring and then the other), and a gentler bloom laid evenly over everything. Kept in
  // the scene, not turning with the ring: `place` puts them each frame.
  const back = new THREE.Group();
  const cores = [wisps(1), wisps(2)].map((map, i) => {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: tint, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: i === 0, toneMapped: false }));
    m.renderOrder = 11;
    back.add(m);
    return m;
  });
  /** a: brightness; reach: how far the beams stretch out (they grow as it swells, then hold as it fades). */
  const setLight = (a: number, reach = a) => {
    group.visible = a > 0.002;
    beamMat.uniforms.uI.value = 0.42 * a; // (soft)
    for (const b of beams) b.scale.set(1, b.userData.len * (0.25 + 0.75 * Math.min(1, reach * 1.4)), 1);
    cores.forEach((c, i) => {
      c.material.opacity = Math.min(1, a * (i ? 0.14 : 0.45)); // (soft; the even bloom gentler still)
      c.scale.setScalar((1.0 + 1.4 * Math.max(a, reach * 0.8)) * (i ? 0.9 : 1.15));
      c.material.rotation += i ? -0.004 : 0.006; // the two layers turning against each other
    });
  };
  /** Put the glow behind the ring as seen from `from` (the even bloom at the ring's centre). */
  const place = (centre: THREE.Vector3, from: THREE.Vector3, ringRadius: number) => {
    const away = centre.clone().sub(from).normalize();
    cores[0].position.copy(centre).addScaledVector(away, ringRadius * 1.15);
    cores[1].position.copy(centre);
  };
  setLight(0);
  return { group, back, setLight, place };
}

/**
 * The polish, on the metal itself (like a watch advert): a bright streak with a white-hot middle gliding
 * diagonally across the ring and coin, following their curves (brighter where the metal faces you). Patched
 * into each trophy material's shader; all of them share these uniforms (off: uI 0).
 */
const SWEEP = {
  uSweep: { value: 0 }, // the gleam's angle round the ring
  uSweepI: { value: 0 },
  uSweepW: { value: 0.22 }, // its head's width (radians)
  uCenter: { value: new THREE.Vector3() },
  uAxX: { value: new THREE.Vector3(1, 0, 0) },
  uAxY: { value: new THREE.Vector3(0, 1, 0) },
  uRingR: { value: 1 }, // the ring's radius in the scene
};
function addSweep(mt: THREE.Material) {
  if (mt.userData.sweep) return;
  mt.userData.sweep = true;
  mt.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, SWEEP);
    sh.vertexShader = sh.vertexShader
      .replace("void main() {", "varying vec3 vSweepWorld;\nvoid main() {")
      .replace("#include <project_vertex>", "#include <project_vertex>\n  vSweepWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("void main() {", "uniform float uSweep; uniform float uSweepI; uniform float uSweepW; uniform vec3 uCenter; uniform vec3 uAxX; uniform vec3 uAxY; uniform float uRingR;\nvarying vec3 vSweepWorld;\nvoid main() {")
      .replace(
        "#include <opaque_fragment>",
        `#include <opaque_fragment>
        if (uSweepI > 0.0) {
          // where this point sits round the ring, and how far from the gleam's head
          vec3 p = vSweepWorld - uCenter;
          float x = dot(p, uAxX), y = dot(p, uAxY);
          float r = length(vec2(x, y)) / uRingR;
          float d = mod(atan(y, x) - uSweep + 3.14159265, 6.28318531) - 3.14159265; // (+: ahead of the head)
          float head = exp(-(d * d) / (uSweepW * uSweepW));
          float trail = d > 0.0 ? 0.0 : 0.3 * exp(d * 3.0);                            // fading behind it
          float rim = smoothstep(0.62, 0.74, r);                                        // the ring, not the coin
          float facing = 0.35 + 0.65 * pow(abs(normal.z), 1.5);                         // follows the metal's curve
          gl_FragColor.rgb += uSweepI * (1.4 * head + trail) * rim * facing * vec3(1.0, 0.95, 0.85);
        }`,
      );
  };
  mt.customProgramCacheKey = () => "trophy-sweep";
  mt.needsUpdate = true;
}

/**
 * The tink at the end of the polish, as a real glint on polished metal: a small light flaring right at the
 * ring's surface (it lights the metal round it), a tiny white-hot point, a soft bloom round it and a faint
 * soft streak (the way a camera sees a glint), all depth-tested, so they sit on the ring.
 */
function makeTink() {
  const group = new THREE.Group();
  const light = new THREE.PointLight(0xfff8ee, 0, 0.9, 2);
  const core = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 8.6, 8), toneMapped: false, transparent: true }));
  const soft = (draw: (g: CanvasRenderingContext2D, n: number) => void) => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 256;
    draw(cv.getContext("2d")!, 256);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  };
  // bloom: a gaussian glow
  const bloom = soft((g, n) => {
    const r = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    for (let i = 0; i <= 10; i++) r.addColorStop(i / 10, `rgba(255,249,236,${Math.exp(-((i / 10) ** 2) * 9).toFixed(3)})`);
    g.fillStyle = r;
    g.fillRect(0, 0, n, n);
  });
  // a faint soft streak, wide and thin (a lens's), and a fainter upright one
  const streak = soft((g, n) => {
    for (const [sx, sy, a] of [[1, 0.05, 0.9], [0.05, 0.55, 0.35]] as const) {
      g.save();
      g.translate(n / 2, n / 2);
      g.scale(sx, sy);
      const r = g.createRadialGradient(0, 0, 0, 0, 0, n / 2);
      r.addColorStop(0, `rgba(255,250,240,${a})`);
      r.addColorStop(0.4, `rgba(255,245,230,${a * 0.25})`);
      r.addColorStop(1, "rgba(255,240,220,0)");
      g.fillStyle = r;
      g.beginPath();
      g.arc(0, 0, n / 2, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  });
  group.add(light, core, bloom, streak);
  /** p: 0 (gone) to 1 (brightest); `at`: on the ring's surface; `out`: the way that surface faces. */
  const set = (p: number, at: THREE.Vector3, out: THREE.Vector3) => {
    group.visible = p > 0.001;
    group.position.copy(at);
    light.position.copy(out).multiplyScalar(0.07); // just off the metal: a true highlight round the glint
    light.intensity = 9 * p;
    core.scale.setScalar(0.004 + 0.009 * p);
    (core.material as THREE.MeshBasicMaterial).opacity = Math.min(1, p * 2);
    bloom.material.opacity = 0.95 * p;
    bloom.scale.setScalar(0.06 + 0.16 * p);
    streak.material.opacity = 0.8 * p * p;
    streak.scale.setScalar(0.1 + 0.5 * p);
  };
  set(0, new THREE.Vector3(), new THREE.Vector3(0, 0, 1));
  return { group, set };
}

let live: { dispose: () => void } | null = null;
let latest = 0; // a newer call wins over one still loading

/** Show the trophy's showcase in `host` (replacing what's there). */
export interface ShowOpts {
  /** The plain scroll wheel zooms (the trophy preview; in the game only a pinch does). */
  wheelZoom?: boolean;
  /** Not earned yet: only the coin, as a still shadow, on plain white. */
  shadow?: boolean;
  /**
   * Just earned: start from the ring you had ("shadow": the shadow coin, a first tier), spin up, flash and
   * turn into this one, then settle. `onFlash` is called at the flash (the page adds its sparkle and words).
   */
  celebrateFrom?: RingMetal | "shadow";
  /**
   * With celebrateFrom: hold before the reveal until this resolves (the day's new trophies, waiting for
   * "Reveal"): the ring you had turning, light leaking out of it in uneven pulses, now and then a surge and a
   * tremble, as if it can't wait to burst; then the reveal plays on from there, in the same scene.
   */
  teaseUntil?: Promise<void>;
  onFlash?: () => void;
  /** The transformation's over (the page brings its words and buttons back). */
  onDone?: () => void;
  /** The preview's scrubber started it again (the page hides its words and buttons again). */
  onRestart?: () => void;
}

export async function showTrophy3d(host: HTMLElement, coin: string, tier: RingMetal, opts: ShowOpts = {}): Promise<void> {
  const mine = ++latest;
  // (with reduced motion: no spin-up, just the new ring)
  // (a tease keeps the ring you had either way: the new one is the surprise)
  const from = matchMedia("(prefers-reduced-motion: reduce)").matches && !opts.teaseUntil ? undefined : opts.celebrateFrom;
  let tease = !!opts.teaseUntil && !!from;
  const [ring, coinModel, drape, fromRing] = await Promise.all([
    loadModel(`${BASE}3d/ring-${tier}.glb`),
    loadModel(`${BASE}3d/coin-${coin}.glb`),
    loadTexture(`${BASE}drapes/${DRAPE[tier]}.webp`),
    from && from !== "shadow" ? loadModel(`${BASE}3d/ring-${from}.glb`) : Promise.resolve(null),
  ]);
  const fromDrape = from && from !== "shadow" ? await loadTexture(`${BASE}drapes/${DRAPE[from]}.webp`) : null;
  if (mine !== latest || !host.isConnected) return;
  live?.dispose();
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const canvas = renderer.domElement;
  canvas.className = "trophy-canvas";
  host.querySelector(".trophy-canvas")?.remove();
  host.append(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf4f2ee);
  // not earned yet: no room, just the plain white and the shadow coin, facing you and holding still
  const still = !!opts.shadow;
  if (!still) scene.add(room(drape, hangOf(DRAPE[tier])));
  // lighting: a low, even sky light for the room, and a small soft spotlight on the ring (it casts the
  // ring's shadow and leaves the walls a softer white around it), with a little fill from the front-right
  scene.add(new THREE.HemisphereLight(0xffffff, 0xe9e2d8, 0.42));
  const spot = new THREE.SpotLight(0xfff4e6, 44, 0, 0.4, 0.7, 2);
  spot.position.set(-0.9, CEILING - 0.15, 2.3);
  spot.target.position.set(0, -0.35, 0);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.radius = 6;
  spot.shadow.bias = -0.0005;
  scene.add(spot, spot.target);
  const fill = new THREE.DirectionalLight(0xffffff, 0.3);
  fill.position.set(2.5, 1, 3);
  scene.add(fill);
  // the metals reflect this room: the white walls and the tapestry's colours
  // the metal reflects this room: with its new tapestry (captured before the celebration's old tapestry goes
  // over it), and in a celebration, with the old one too, for the old ring until the flash
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(scene, 0.03).texture;
  let envOld: THREE.Texture | null = null;
  scene.environment = env;
  // the celebration: the old tapestry (plain white cloth for a first tier) laid over the new one, faded away
  // as the ring transforms
  let oldCloth: THREE.Mesh | null = null;
  const cloth = scene.getObjectByName("cloth") as THREE.Mesh | undefined;
  if (from && cloth) {
    const m = (cloth.material as THREE.MeshPhysicalMaterial).clone();
    if (fromDrape) {
      m.map = fromDrape;
      m.emissiveMap = fromDrape;
    } else {
      m.map = null;
      m.emissiveMap = null;
      m.color.set(0xf6f4f0);
      m.emissive.set(0xf6f4f0);
      m.emissiveIntensity = 0.6;
    }
    Object.assign(m, { transparent: true, opacity: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
    oldCloth = new THREE.Mesh(cloth.geometry, m);
    oldCloth.receiveShadow = true;
    scene.add(oldCloth);
    envOld = pmrem.fromScene(scene, 0.03).texture;
    scene.environment = envOld;
  }

  // the trophy, scaled so the ring's radius is 1
  const trophy = new THREE.Group();
  const ringObj = ring.scene.clone(true);
  const c = coinModel.scene.clone(true);
  // the coin's metal (its frosted parts kept frosted), or the shadow's dull grey
  const strike = (metal: RingMetal | "shadow") =>
    c.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (!m.userData.names) m.userData.names = (Array.isArray(m.material) ? m.material : [m.material]).map((mt) => mt.name);
      const tinted = (m.userData.names as string[]).map((n) => (metal === "shadow" ? SHADOW_COIN : coinMaterial(metal, /frost/i.test(n))));
      m.material = tinted.length > 1 ? tinted : tinted[0];
      m.castShadow = true;
    });
  const ringBox = new THREE.Box3().setFromObject(ringObj);
  const rr = ringBox.getBoundingSphere(new THREE.Sphere()).radius || 1; // (the scene's scale: the ring and room as tuned)
  const ringR = Math.max(ringBox.max.x - ringBox.min.x, ringBox.max.y - ringBox.min.y) / 2 || rr; // the ring's real radius
  const castAll = (o: THREE.Object3D) => o.traverse((x) => ((x as THREE.Mesh).isMesh ? ((x as THREE.Mesh).castShadow = true) : null));
  const fromObj = fromRing ? fromRing.scene.clone(true) : null;
  if (fromObj) castAll(fromObj);
  castAll(ringObj);
  /** Show a stage of the trophy: a ring (with the coin in its metal), or the shadow coin alone, bigger. */
  const showAs = (stage: "shadow" | "from" | "to") => {
    for (const o of [ringObj, fromObj]) if (o) trophy.remove(o);
    if (stage === "to") trophy.add(ringObj);
    if (stage === "from" && fromObj) trophy.add(fromObj);
    strike(stage === "shadow" ? "shadow" : stage === "from" ? (from as RingMetal) : tier);
    trophy.scale.setScalar(stage === "shadow" ? 2.6 / rr : 1 / rr);
    if (from && stage === "to")
      trophy.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) for (const mt of Array.isArray(m.material) ? m.material : [m.material]) addSweep(mt);
      });
  };
  trophy.add(c);
  showAs(opts.shadow || from === "shadow" ? "shadow" : from ? "from" : "to");
  const spin = new THREE.Group(); // turns round the vertical; `trophy` tilts inside it
  spin.add(trophy);
  scene.add(spin);

  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 40);
  const look = new THREE.Vector3(0, -0.42, 0); // (the ring sits a little high: the words are over the bottom)
  // full screen's framing (0 the page's, 1 full screen's) and its glide between them
  let fullK = 0, fullFrom = 0, fullTarget = -1, fullAt = -1;
  const FULL_MS = 650;
  const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
  const glideFull = () => {
    if (fullAt < 0 || fullK === fullTarget) return;
    const k = Math.min(1, (performance.now() - fullAt) / FULL_MS);
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; // (ease in and out)
    fullK = k >= 1 ? fullTarget : lerp(fullFrom, fullTarget, e);
    size();
  };
  const size = () => {
    const w = host.clientWidth;
    const h = host.clientHeight || w;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // far enough back that the ring (and a little of the room) fits across a narrow stage
    const halfH = THREE.MathUtils.degToRad(camera.fov / 2);
    const halfW = Math.atan(Math.tan(halfH) * camera.aspect);
    // (a tall phone screen: closer, the ring nearly across it and the tapestry and carpet filling the frame,
    // not a small ring in a tall room; owner, 2026-12-06)
    // Full screen has no words over the bottom: the ring in the middle, all of it in view (owner, 2026-12-06)
    // (going in or out it glides there: fullK eases towards the page's state in the animation loop)
    const target = host.closest(".is-full") ? 1 : 0;
    if (fullAt < 0) fullK = fullFrom = target; // (opening: already there)
    if (target !== fullTarget) {
      fullTarget = target;
      fullFrom = fullK;
      fullAt = performance.now();
    }
    const f = fullK;
    const across = lerp(halfW < halfH ? 0.95 : 1.5, halfW < halfH ? 1.12 : 1.6, f);
    const d = Math.max(4.6, across / Math.tan(Math.min(halfH, halfW))) * zoom; // the ring with room round it
    const lift = 0.3 * f; // (the ring sits a little high for the words; not in full screen)
    camera.position.set(0, 0.45 + lift + (zoom - 1) * 0.35, d); // a touch higher as it pulls back, to see the carpet
    camera.lookAt(look.x, look.y + lift, look.z);
    camera.updateProjectionMatrix();
  };
  // zoom: pinch (two fingers, or a trackpad pinch); the plain scroll wheel too where asked (the trophy preview),
  // not on the game's trophy page, where it scrolls the page
  // In the game you can only pull back a little (the studio round the tapestry stays out of sight): past
  // that it stretches with resistance, and springs back with a small bounce when you let go. The trophy
  // preview (wheelZoom) zooms all the way out. In: close enough to see the ring's engraving (owner, 2026-12-06: 0.7 wasn't).
  // The camera follows your fingers a touch behind (smoothed), and a pinch let go mid-move carries on a
  // little and slows (inertia; owner, 2026-12-06). `zoomRaw` is where the fingers have put it, `zoom` where
  // the camera is.
  let zoom = 1, zoomRaw = 1, zoomAt = 0, zoomVel = 0, springing = false;
  const ZOOM_MIN = 0.5, ZOOM_MAX = opts.wheelZoom ? 2.8 : 1.2, STRETCH = 0.22; // (how far past ZOOM_MAX it gives)
  const RAW_MAX = opts.wheelZoom ? ZOOM_MAX : ZOOM_MAX * 2, RAW_MIN = ZOOM_MIN * 0.5;
  const STRETCH_IN = 0.08; // (how far in past ZOOM_MIN it gives: it's closer, so less)
  /** Where zoomRaw puts the camera: past either limit it gives less and less (resistance; owner, 2026-12-06). */
  const zoomGoal = () =>
    zoomRaw > ZOOM_MAX ? ZOOM_MAX + STRETCH * (1 - Math.exp(-(zoomRaw - ZOOM_MAX) / STRETCH))
    : zoomRaw < ZOOM_MIN ? ZOOM_MIN - STRETCH_IN * (1 - Math.exp(-(ZOOM_MIN - zoomRaw) / STRETCH_IN))
    : zoomRaw;
  /** The limit the camera's past (to spring back to), if it is. */
  const pastLimit = (z: number) => (z > ZOOM_MAX + 0.0005 ? ZOOM_MAX : z < ZOOM_MIN - 0.0005 ? ZOOM_MIN : null);
  const zoomBy = (f: number) => {
    const now = performance.now(), gap = (now - zoomAt) / 1000;
    // how fast it's zooming (log scale, per second), smoothed over the last few moves
    const v = Math.log(f) / Math.max(0.008, gap);
    zoomVel = gap < 0.1 ? zoomVel * 0.6 + v * 0.4 : v * 0.4;
    zoomRaw = Math.min(RAW_MAX, Math.max(RAW_MIN, zoomRaw * f));
    zoomAt = now;
    springing = false;
  };
  /**
   * After a pull past the limit: back to it the way the game's globe springs back from a pinch (main.ts:
   * 560 ms, cubic-bezier(0.34, 1.56, 0.64, 1), one small overshoot, then still; owner, 2026-12-06: the
   * old spring wobbled too much).
   */
  const SPRING_MS = 560;
  const ease = (x: number) => {
    // cubic-bezier(0.34, 1.56, 0.64, 1): solve for t where the curve's x is `x`, return its y
    const bx = (t: number) => 3 * (1 - t) * (1 - t) * t * 0.34 + 3 * (1 - t) * t * t * 0.64 + t * t * t;
    const by = (t: number) => 3 * (1 - t) * (1 - t) * t * 1.56 + 3 * (1 - t) * t * t * 1 + t * t * t;
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (bx(m) < x) lo = m;
      else hi = m;
    }
    return by((lo + hi) / 2);
  };
  let springFrom = 0, springTo = 0, springAt = 0;
  /** Each frame: the camera eases after the fingers, glides on after a flick, and springs back from a pull too far. */
  const stepZoom = (dt: number) => {
    const now = performance.now();
    const fingers = touches.size === 2;
    // two fingers resting: no more glide owed
    if (fingers && now - zoomAt > 50) zoomVel = 0;
    const held = fingers || now - zoomAt < 50;
    if (!held && zoomVel !== 0 && !springing) {
      // inertia: carry on, slowing (and quickly, against the resistance past the limit)
      zoomRaw = Math.min(RAW_MAX, Math.max(RAW_MIN, zoomRaw * Math.exp(zoomVel * dt)));
      zoomVel *= Math.exp(-(zoomRaw > ZOOM_MAX || zoomRaw < ZOOM_MIN ? 18 : 6) * dt);
      if (Math.abs(zoomVel) < 0.03 || zoomRaw <= RAW_MIN || zoomRaw >= RAW_MAX) zoomVel = 0;
    }
    if (springing || (!held && zoomVel === 0 && pastLimit(zoom) !== null && pastLimit(zoomGoal()) !== null)) {
      if (!springing) {
        springing = true;
        springFrom = zoom;
        springTo = pastLimit(zoom)!;
        springAt = now;
      }
      const k = Math.min(1, (now - springAt) / SPRING_MS);
      zoom = springFrom + (springTo - springFrom) * ease(k);
      if (k >= 1) {
        zoom = springTo;
        springing = false;
      }
      zoomRaw = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoomRaw));
      size();
      return;
    }
    const goal = zoomGoal();
    if (Math.abs(goal - zoom) < 0.0004) {
      if (zoom !== goal) {
        zoom = goal;
        size();
      }
      return;
    }
    zoom += (goal - zoom) * (1 - Math.exp(-14 * dt)); // (a touch behind the fingers: smooth, not laggy)
    size();
  };
  canvas.addEventListener("wheel", (e) => {
    if (opts.shadow || (!e.ctrlKey && !opts.wheelZoom)) return;
    e.preventDefault();
    zoomBy(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
  }, { passive: false });
  const ro = new ResizeObserver(size);
  ro.observe(host);
  // (in and out of full screen: the page's class changes, sometimes after its size does)
  const page = host.closest(".trophy-page");
  const mo = new MutationObserver(size);
  if (page) mo.observe(page, { attributes: true, attributeFilter: ["class"] });
  size();

  // turning: slowly on its own; drag to spin it (it keeps spinning, slowing back to its own pace)
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // the slow turn stays even with reduced motion (the owner wants it; only the reveal is skipped)
  const CRUISE = still ? 0 : 0.35; // radians a second
  // the celebration: spin up for SPIN_UP s, flash and turn into the new ring, then settle back to cruising
  // spin up for SPIN_UP s, faster and faster, the light swelling round it at the end; then a dazzling flash,
  // it's the new ring, the tapestry changes inside the flash, and it settles
  // then the new ring is polished: a streak of light glides across its metal, its shine turned up (POLISH s to
  // POLISH_END s), then a glint on its rim (TINK s), with the words coming back
  const SPIN_UP = 3.6, TOP_SPEED = 34, SWELL = 1.3, FADE = 0.45;
  // the glint grows where the gleam's head comes to rest, just as the gleam fades out (only its last tenth
  // of a second shared), and the words and buttons start fading in as it brightens (DONE: onDone)
  const POLISH = SPIN_UP + 2.3, POLISH_END = POLISH + 2.1, TINK = POLISH_END - 0.1, GLINT = 1.3, DONE = TINK + 0.35;
  const GLEAM_FROM = Math.PI * 0.75, GLEAM_TURN = -Math.PI * 2; // (from the upper left, once round, clockwise)
  const END = TINK + GLINT + 0.2; // (the glint's whole life, and a moment more for the preview's scrubber)
  let party = from && !tease ? 0 : -1; // seconds into it (-1: none)
  let doneSent = false;
  /** Held by the preview's scrubber (dev: window.__reveal), else it plays in real time. */
  const ctl = { held: false, t: 0 };
  // the dazzling light: 3D beams and a glowing core turning with the ring, a real light flaring at the
  // ring, and the whole scene blazing brighter at the flash
  let light: ReturnType<typeof makeLight> | null = null;
  const flare = new THREE.PointLight(0xfff2dc, 0, 0, 2);
  if (from) {
    light = makeLight(new THREE.Color(LIGHT_TINT[tier]));
    flare.color.set(LIGHT_TINT[tier]);
    spin.add(light.group);
    scene.add(light.back);
    scene.add(flare);
  }
  const EXPOSURE = renderer.toneMappingExposure;
  let tink: ReturnType<typeof makeTink> | null = null;
  SWEEP.uSweepI.value = 0;
  if (from) {
    tink = makeTink();
    scene.add(tink.group);
  }
  /** Turn the metal's reflections up (1 = as made). */
  const shineWas = new Map<THREE.MeshStandardMaterial, number>();
  const shine = (f: number) =>
    trophy.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      for (const mt of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) {
        if (mt.envMapIntensity === undefined) continue;
        if (!shineWas.has(mt)) shineWas.set(mt, mt.envMapIntensity);
        mt.envMapIntensity = shineWas.get(mt)! * f;
      }
    });

  // the spin's speed through the celebration (faster and faster to the flash, then easing back to cruising),
  // and its angle at any moment (summed once, so the scrubber can jump anywhere)
  const speedAt = (t: number) =>
    t < SPIN_UP ? CRUISE + (TOP_SPEED - CRUISE) * Math.pow(t / SPIN_UP, 2.6) : CRUISE + (TOP_SPEED - CRUISE) * Math.exp(-1.5 * (t - SPIN_UP));
  const STEP = 1 / 240;
  const angles: number[] = [0];
  for (let t = 0; t < END + STEP; t += STEP) angles.push(angles[angles.length - 1] + speedAt(t) * STEP);
  const angleAt = (t: number) => {
    const f = t / STEP, i = Math.min(angles.length - 2, Math.floor(f));
    return angles[i] + (angles[i + 1] - angles[i]) * (f - i);
  };
  let spin0 = spin.rotation.y; // (a tease: wherever it had turned to when the reveal began)
  let shown: "from" | "to" | null = null;
  let flashSent = false;
  /** Everything about the celebration at time t (seconds since it began). */
  const applyParty = (t: number) => {
    spin.rotation.y = spin0 + angleAt(t);
    vel = speedAt(t);
    // before the flash: the ring you had; after: the new one, popping a little larger then settling
    const want = t < SPIN_UP ? "from" : "to";
    if (want !== shown) {
      shown = want;
      showAs(want === "to" ? "to" : from === "shadow" ? "shadow" : "from");
    }
    if (t >= SPIN_UP) {
      const pop = Math.max(0, 1 - (t - SPIN_UP) * 1.6);
      trophy.scale.setScalar((1 / rr) * (1 + 0.22 * pop * pop));
      if (!flashSent && !ctl.held) {
        flashSent = true;
        opts.onFlash?.();
      }
    }
    // the light: swelling round the ring before the flash, then dying away; at the flash itself the scene
    // blazes (its exposure flares, then settles back)
    if (light) {
      // after the flash it dies away slowly and smoothly (2.4 s, easing out), the beams holding their reach
      // as they fade rather than pulling back in
      const ease = (v: number) => v * v * (3 - 2 * v);
      const up = (t - (SPIN_UP - SWELL)) / SWELL, down = Math.min(1, Math.max(0, (t - SPIN_UP) / 2.4));
      const a = t < SPIN_UP ? Math.max(0, up) ** 2 : 1 - ease(down);
      const reach = t < SPIN_UP ? a : 1 - 0.35 * ease(down);
      light.setLight(a, reach);
      trophy.updateWorldMatrix(true, false);
      light.place(new THREE.Vector3().setFromMatrixPosition(trophy.matrixWorld), camera.position, ringR / rr);
      glowFromWithin(a);
      light.group.rotation.z = t * 0.6 + Math.max(0, Math.min(t, SPIN_UP + 2.4) - (SPIN_UP - SWELL)) * 1.2;
      flare.intensity = 28 * a;
      const settle = Math.min(1, Math.max(0, (t - SPIN_UP) / 1.6));
      const blaze = t < SPIN_UP ? Math.max(0, (t - (SPIN_UP - 0.25)) / 0.25) ** 2 : (1 - ease(settle)) ** 2;
      renderer.toneMappingExposure = EXPOSURE * (1 + 0.65 * blaze);
    }
    // the tapestry and the metal's reflections change at the flash, quickly, inside the burst of light
    scene.environment = envOld && t < SPIN_UP ? envOld : env;
    if (oldCloth) {
      const op = 1 - Math.min(1, Math.max(0, (t - (SPIN_UP - FADE * 0.3)) / FADE));
      (oldCloth.material as THREE.MeshPhysicalMaterial).opacity = op;
      oldCloth.visible = op > 0.001;
    }
    // the polish, as it slows: a gleam travelling round the ring's rim (a bright head, a fading trail), the
    // metal extra shiny meanwhile; it ends in the tink, where the gleam stops
    const k = (t - POLISH) / (POLISH_END - POLISH);
    const on = k > 0 && k < 1;
    const ease = (v: number) => v * v * (3 - 2 * v);
    const gleamAt = GLEAM_FROM + GLEAM_TURN * ease(Math.min(1, Math.max(0, k)));
    trophy.updateWorldMatrix(true, false);
    SWEEP.uCenter.value.setFromMatrixPosition(trophy.matrixWorld);
    SWEEP.uAxX.value.set(1, 0, 0).transformDirection(trophy.matrixWorld);
    SWEEP.uAxY.value.set(0, 1, 0).transformDirection(trophy.matrixWorld);
    SWEEP.uSweep.value = gleamAt;
    SWEEP.uSweepW.value = 0.2;
    SWEEP.uRingR.value = ringR / rr;
    SWEEP.uSweepI.value = on ? 1.5 * Math.min(1, k * 6) * Math.min(1, (1 - k) * 5) : 0;
    shine(on ? 1 + 0.7 * Math.sin(Math.PI * k) : 1);
    // the tink: a glint on the ring's outer corner (where its face rounds into its outside edge, on the side
    // towards you), where the gleam stops
    if (tink) {
      const tk = (t - TINK) / GLINT;
      // a smooth swell and fade (no edge at either end), its peak a little early
      const p = tk > 0 && tk < 1 ? 0.5 - 0.5 * Math.cos(2 * Math.PI * Math.pow(tk, 0.8)) : 0;
      if (p > 0) {
        const end = GLEAM_FROM + GLEAM_TURN;
        const faceOut = new THREE.Vector3(0, 0, 1).transformDirection(trophy.matrixWorld);
        const side = faceOut.dot(camera.position.clone().sub(SWEEP.uCenter.value)) >= 0 ? 1 : -1;
        const face = (ringBox.max.z - ringBox.min.z) / 2, cz = (ringBox.max.z + ringBox.min.z) / 2;
        const at = trophy.localToWorld(new THREE.Vector3(Math.cos(end) * ringR * 0.975, Math.sin(end) * ringR * 0.975, cz + side * face * 0.8));
        // the light just off the corner: half outwards from the ring, half towards you
        const radial = new THREE.Vector3(Math.cos(end), Math.sin(end), 0).transformDirection(trophy.matrixWorld);
        const out = radial.addScaledVector(faceOut, side).normalize();
        tink.set(p, at, out);
      } else tink.set(0, SWEEP.uCenter.value, new THREE.Vector3(0, 0, 1));
    }
  };
  // the preview's scrubber (dev only): hold, scrub, step, play on, start again
  const revealApi = {
      duration: END,
      phases: { swell: SPIN_UP - SWELL, flash: SPIN_UP, polish: POLISH, tink: TINK, done: DONE },
      get t() { return party; },
      get held() { return ctl.held; },
      set(t: number) { ctl.held = true; ctl.t = t; party = Math.max(0, Math.min(END, t)); },
      pause() { ctl.held = true; ctl.t = party; },
      play() {
        if (party >= END) {
          party = 0;
          flashSent = doneSent = false;
          opts.onRestart?.();
        }
        ctl.held = false;
      },
      restart() { party = 0; ctl.held = false; flashSent = false; doneSent = false; opts.onRestart?.(); },
    };
  const W = window as unknown as { __reveal?: unknown; __trophyPose?: (turn: number | null) => void };
  if (import.meta.env.DEV && from) W.__reveal = revealApi;
  // (dev: hold the showcase at a point of one whole turn, 0…1, for frame-exact loops (marketing GIFs);
  // the hover bobs a whole number of times per turn, so the last frame meets the first. null: let go)
  let pose: { turn: number; from: number } | null = null;
  if (import.meta.env.DEV)
    W.__trophyPose = (turn) => (pose = turn === null ? null : { turn, from: pose?.from ?? spin.rotation.y });
  /** The ring and coin lit from inside: their own surfaces glow warm white with the light (put back after). */
  const lit = new Map<THREE.MeshStandardMaterial, { c: THREE.Color; i: number }>();
  const glowFromWithin = (a: number) =>
    trophy.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      for (const mt of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) {
        if (!mt.emissive) continue;
        if (!lit.has(mt)) lit.set(mt, { c: mt.emissive.clone(), i: mt.emissiveIntensity });
        const was = lit.get(mt)!;
        if (a < 0.002) {
          mt.emissive.copy(was.c);
          mt.emissiveIntensity = was.i;
        } else {
          mt.emissive.set(LIGHT_TINT[tier]);
          mt.emissiveIntensity = 1.0 * a;
        }
      }
    });
  /**
   * The tease: the reveal's light held low and restless (two slow waves and a quicker one), with a surge every
   * couple of seconds, the ring trembling as it surges. With reduced motion: a steady soft glow.
   */
  const teaseAt = (t: number) => {
    if (!light) return;
    const surge = calm ? 0 : Math.pow(Math.max(0, Math.sin(t * 2.4)), 14) * (0.6 + 0.4 * Math.sin(t * 0.7));
    const a = calm ? 0.08 : 0.06 + 0.025 * Math.sin(t * 1.7) + 0.015 * Math.sin(t * 4.3 + 1) + 0.01 * Math.sin(t * 9.1 + 2) + 0.14 * surge;
    light.setLight(a, 0.3 + 0.6 * a);
    trophy.position.x = calm ? 0 : 0.012 * surge * Math.sin(t * 55);
    trophy.updateWorldMatrix(true, false);
    light.place(new THREE.Vector3().setFromMatrixPosition(trophy.matrixWorld), camera.position, ringR / rr);
    glowFromWithin(a * 0.8);
    light.group.rotation.z = t * 0.5;
    flare.intensity = 28 * a;
  };
  let vel = CRUISE, tilt = 0, drag: { x: number; y: number; t: number } | null = null;
  // the coin, spun by itself: it coasts, slows, and comes to rest showing its front or its back
  let coinDrag: { x: number; t: number } | null = null, coinVel = 0;
  const ray = new THREE.Raycaster();
  const touches = new Map<number, { x: number; y: number }>();
  let pinch = 0; // the distance between two fingers, while pinching
  const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  canvas.addEventListener("pointerdown", (e) => {
    if (still || tease || (party >= 0 && party < DONE)) return; // (not during the celebration, nor the tease)
    if (party >= 0 && party < END && !ctl.held) {
      // (grabbed during the glint: the celebration hands over, the glint gone)
      party = END;
      applyParty(END);
    }
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    if (touches.size === 2) { pinch = spread(); drag = coinDrag = null; return; }
    // on the coin: spin the coin by itself; anywhere else: turn the whole trophy
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    if (ray.intersectObject(c, true).length) {
      coinDrag = { x: e.clientX, t: performance.now() };
      coinVel = 0;
      return;
    }
    drag = { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  canvas.addEventListener("pointermove", (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2 && pinch) {
      const d = spread();
      zoomBy(pinch / Math.max(1, d));
      pinch = d;
      return;
    }
    if (coinDrag) {
      const now = performance.now(), dt = Math.max(1, now - coinDrag.t) / 1000;
      const turn = ((e.clientX - coinDrag.x) * 7) / Math.max(200, host.clientWidth);
      c.rotation.y += turn;
      coinVel = turn / dt;
      coinDrag = { x: e.clientX, t: now };
      return;
    }
    if (!drag) return;
    const now = performance.now(), dt = Math.max(1, now - drag.t) / 1000, k = 5 / Math.max(200, host.clientWidth);
    const turn = (e.clientX - drag.x) * k;
    spin.rotation.y += turn;
    vel = turn / dt;
    tilt = Math.max(-0.5, Math.min(0.5, tilt + (e.clientY - drag.y) * k * 0.6));
    drag = { x: e.clientX, y: e.clientY, t: now };
  });
  const release = (e: PointerEvent) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = 0;
    drag = coinDrag = null;
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);

  // the tease over ("Reveal"): the reveal plays on from where the ring had turned to; with reduced motion,
  // straight to the new ring
  opts.teaseUntil?.then(() => {
    if (!tease) return;
    tease = false;
    trophy.position.x = 0;
    if (calm) {
      light?.setLight(0);
      glowFromWithin(0);
      flare.intensity = 0;
      showAs("to");
      scene.environment = env;
      if (oldCloth) oldCloth.visible = false;
      opts.onDone?.();
      return;
    }
    spin0 = spin.rotation.y;
    party = 0;
  });
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    if (!canvas.isConnected) return dispose();
    const dt = Math.min(0.05, clock.getDelta());
    if (!host.offsetParent) return; // the dialog's closed or the page is hidden: don't draw
    stepZoom(dt);
    glideFull();
    if (pose) {
      spin.rotation.y = pose.from + pose.turn * Math.PI * 2;
      trophy.rotation.x = 0;
      trophy.position.y = calm || still ? 0 : Math.sin(pose.turn * Math.PI * 2 * 4) * 0.025;
      renderer.render(scene, camera);
      return;
    }
    if (party >= 0 && (party < END || ctl.held)) {
      // the celebration, as a pure function of its time (so the preview can hold it, scrub it, step it)
      party = ctl.held ? Math.max(0, Math.min(END, ctl.t)) : party + dt;
      applyParty(party);
      if (!ctl.held && party >= DONE && !doneSent) {
        doneSent = true;
        opts.onDone?.();
      }
      if (!ctl.held && party >= END) {
        vel = CRUISE; // (on with its usual slow turn from here)
        if (oldCloth) oldCloth.visible = false; // (faded out by now; kept for the preview's replays)
      }
    } else if (!drag) {
      vel += (CRUISE - vel) * Math.min(1, dt * (party >= 0 ? 0.9 : 1.2));
      spin.rotation.y += vel * dt;
      tilt += (0 - tilt) * Math.min(1, dt * 2.5);
    }
    if (!coinDrag && (coinVel !== 0 || c.rotation.y % Math.PI !== 0)) {
      c.rotation.y += coinVel * dt;
      coinVel *= Math.exp(-1.1 * dt);
      if (Math.abs(coinVel) < 0.8) {
        // slow enough: ease round to the nearest face (front or back)
        coinVel = 0;
        const rest = Math.round(c.rotation.y / Math.PI) * Math.PI;
        c.rotation.y += (rest - c.rotation.y) * Math.min(1, dt * 3);
        if (Math.abs(rest - c.rotation.y) < 0.001) c.rotation.y = rest;
      }
    }
    trophy.rotation.x = tilt;
    trophy.position.y = calm || still ? 0 : Math.sin(clock.elapsedTime * 0.9) * 0.025; // hovering
    if (tease) teaseAt(clock.elapsedTime);
    renderer.render(scene, camera);
  });
  function dispose() {
    renderer.setAnimationLoop(null);
    if (W.__reveal === revealApi) delete W.__reveal; // (the preview's scrubber: this reveal's gone)
    for (const [mt, was] of shineWas) mt.envMapIntensity = was;
    SWEEP.uSweepI.value = 0;
    for (const [mt, was] of lit) {
      // (the ring's materials are shared with the cached model: leave them as they were)
      mt.emissive.copy(was.c);
      mt.emissiveIntensity = was.i;
    }
    ro.disconnect();
    mo.disconnect();
    env.dispose();
    envOld?.dispose();
    pmrem.dispose();
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.parent && !trophy.getObjectById(m.id)) m.geometry.dispose();
    });
    renderer.dispose();
    canvas.remove();
    if (live?.dispose === dispose) live = null;
  }
  live = { dispose };
}
