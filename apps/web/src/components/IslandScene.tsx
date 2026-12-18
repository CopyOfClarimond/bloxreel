"use client";
/* eslint-disable react-hooks/immutability -- three.js objects are mutated per frame in useFrame by design (R3F pattern) */

import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { ContactShadows, Sparkles, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { useMotionPaused } from "@/lib/motionPause";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

type Progress = React.RefObject<number>;
type Vec3 = [number, number, number];

const { damp, smoothstep, clamp, lerp } = THREE.MathUtils;

/* ---------- scan hologram: island materials share these uniforms ---------- */
const SCAN = { uScanY: { value: 0 }, uScanOn: { value: 0 } };
function holoPatch(shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, SCAN);
  shader.vertexShader = "varying vec3 vHoloW;\n" + shader.vertexShader.replace(
    "#include <project_vertex>",
    `#include <project_vertex>
    vec4 holoW = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      holoW = instanceMatrix * holoW;
    #endif
    vHoloW = (modelMatrix * holoW).xyz;`,
  );
  shader.fragmentShader = "varying vec3 vHoloW;\nuniform float uScanY;\nuniform float uScanOn;\n" + shader.fragmentShader.replace(
    "#include <dithering_fragment>",
    `#include <dithering_fragment>
    float hk = uScanOn * (1.0 - smoothstep(0.35, 1.0, abs(vHoloW.y - uScanY)));
    if (hk > 0.0) {
      // skip the grid axis a face is flat on, or the whole face would light up
      vec3 fn = abs(normalize(cross(dFdx(vHoloW), dFdy(vHoloW))));
      vec3 gl3 = smoothstep(vec3(0.45), vec3(0.5), abs(fract(vHoloW * 1.6) - 0.5)) * (1.0 - smoothstep(vec3(0.7), vec3(0.95), fn));
      float grid = max(gl3.x, max(gl3.y, gl3.z));
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.227, 0.659, 1.0), 0.75 * hk) + vec3(0.5, 0.8, 1.0) * grid * hk;
    }`,
  );
}
const holo = <T extends THREE.Material>(m: T) => {
  m.onBeforeCompile = holoPatch;
  return m;
};

const matCache = new Map<string, THREE.MeshStandardMaterial>();
const mat = (c: string) => {
  let m = matCache.get(c);
  if (!m) matCache.set(c, (m = holo(new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0 }))));
  return m;
};
const geoCache = new Map<string, RoundedBoxGeometry>();
const rb = (w: number, h: number, d: number) => {
  const k = `${w}|${h}|${d}`;
  let g = geoCache.get(k);
  if (!g) geoCache.set(k, (g = new RoundedBoxGeometry(w, h, d, 1, 0.025 * Math.min(w, h, d))));
  return g;
};

function Cube({ p = [0, 0, 0], s = [1, 1, 1], c }: { p?: Vec3; s?: Vec3; c: string }) {
  return <mesh geometry={rb(...s)} material={mat(c)} position={p} />;
}

/* ---------- island: 3 stacked rounded slabs ---------- */
function Island() {
  return (
    <>
      <Cube p={[0, -0.35, 0]} s={[10, 0.7, 10]} c="#5ED68A" />
      <Cube p={[0, -0.7 - 0.7, 0]} s={[9.2, 1.4, 9.2]} c="#C98B58" />
      <Cube p={[0, -2.1 - 0.6, 0]} s={[7, 1.2, 7]} c="#B8794A" />
    </>
  );
}

function Trees() {
  return (
    <>
      {([[-3.9, -3.9], [3.6, -2.8], [-3.8, 3.7]] as const).map(([x, z]) => (
        <group key={x} position={[x, 0, z]}>
          <Cube p={[0, 0.7, 0]} s={[0.5, 1.4, 0.5]} c="#9A6A43" />
          <Cube p={[0, 2.2, 0]} s={[1.8, 1.6, 1.8]} c="#3FBF73" />
          <Cube p={[0, 3.4, 0]} s={[1.2, 0.8, 1.2]} c="#52D487" />
        </group>
      ))}
    </>
  );
}

const BOSS: Vec3 = [-0.6, 0, -0.2];
const PAD_GEO = new THREE.CylinderGeometry(1.4, 1.4, 0.25, 32);

function Boss({ still }: { still: boolean }) {
  const g = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (g.current) g.current.position.y = 1.05 + (still ? 0 : Math.sin(clock.elapsedTime * 2) * 0.08);
  });
  return (
    <group position={BOSS}>
      <mesh geometry={PAD_GEO} material={mat("#D9DEE6")} position={[0, 0.125, 0]} />
      <group ref={g} position={[0, 1.05, 0]}>
        <Cube s={[1.6, 1.6, 1.6]} c="#FF5A5F" />
        {[-0.4, 0.4].map((x) => (
          <group key={x}>
            <Cube p={[x, 0.2, 0.8]} s={[0.3, 0.3, 0.3]} c="#FFFFFF" />
            <Cube p={[x, 0.2, 0.93]} s={[0.14, 0.14, 0.14]} c="#1B1B22" />
          </group>
        ))}
      </group>
    </group>
  );
}

const COIN_GEO = new THREE.CylinderGeometry(0.3, 0.3, 0.1, 24).rotateX(Math.PI / 2);
const COIN_MAT = holo(new THREE.MeshStandardMaterial({ color: "#FFC53D", emissive: "#8a5a00", emissiveIntensity: 0.25, metalness: 0.6, roughness: 0.25 }));
// laps around the boss: clear of its pad, the trees, lamps and island edge, and not hidden behind the hero phones
const AVATAR_CENTER = BOSS;
const WALK_R = 2.9;
const WALK_SPEED = 0.5; // rad/s
const COINS = Array.from({ length: 7 }, (_, i) => {
  const a = (i / 7) * Math.PI * 2 + 0.5;
  return { a, x: AVATAR_CENTER[0] + Math.sin(a) * WALK_R, z: AVATAR_CENTER[2] + Math.cos(a) * WALK_R };
});
const SPARK_GEO = new THREE.SphereGeometry(0.07, 8, 6);
const SPARKS = Array.from({ length: 6 }, (_, k) => [Math.cos((k / 6) * Math.PI * 2), Math.sin((k / 6) * Math.PI * 2)] as const);

function Coins({ still }: { still: boolean }) {
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  const bursts = useRef<(THREE.Group | null)[]>([]);
  const hit = useRef(COINS.map(() => -10));
  const sparkMats = useMemo(() => COINS.map(() => new THREE.MeshBasicMaterial({ color: "#FFD45A", transparent: true, depthWrite: false, toneMapped: false })), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const walk = t * WALK_SPEED;
    refs.current.forEach((m, i) => {
      const b = bursts.current[i];
      if (!m || !b) return;
      m.rotation.y = still ? i : t * 2 + i;
      m.position.y = 0.9 + (still ? 0 : Math.sin(t * 2 + i * 1.3) * 0.1);
      let age = t - hit.current[i];
      const gap = walk - COINS[i].a;
      // chord distance between avatar and coin on the same circle
      if (!still && age > 2.8 && 2 * WALK_R * Math.abs(Math.sin(gap / 2)) < 0.6) {
        hit.current[i] = t;
        age = 0;
      }
      let sc = 1;
      if (!still && age < 0.12) sc = 1 + (age / 0.12) * 0.7;
      else if (!still && age < 0.2) sc = 1.7 * (1 - (age - 0.12) / 0.08);
      else if (!still && age < 2.5) sc = 0;
      else if (!still && age < 2.8) {
        const u = (age - 2.5) / 0.3 - 1;
        sc = 1 + 2.7 * u * u * u + 1.7 * u * u; // back-out
      }
      m.scale.setScalar(Math.max(sc, 0));
      m.visible = sc > 0.001;
      b.visible = !still && age < 0.5;
      if (!b.visible) return;
      const f = age / 0.5;
      sparkMats[i].opacity = 1 - f * f;
      b.children.forEach((c, k) => {
        const r = 0.15 + 0.9 * f * (2 - f);
        c.position.set(SPARKS[k][0] * r, Math.sin(f * Math.PI) * (k % 2 ? 0.7 : 0.35), SPARKS[k][1] * r);
        c.scale.setScalar(1 - 0.6 * f);
      });
    });
  });
  return (
    <>
      {COINS.map((c, i) => (
        <group key={i} position={[c.x, 0, c.z]}>
          <mesh ref={(m) => { refs.current[i] = m; }} geometry={COIN_GEO} material={COIN_MAT} position={[0, 0.9, 0]} />
          <group ref={(g) => { bursts.current[i] = g; }} position={[0, 0.9, 0]} visible={false}>
            {SPARKS.map((_, k) => (
              <mesh key={k} geometry={SPARK_GEO} material={sparkMats[i]} />
            ))}
          </group>
        </group>
      ))}
    </>
  );
}

const PADS: { p: Vec3; c: string }[] = [
  { p: [5.9, 0.5, -1.2], c: "#7AA7FF" },
  { p: [7, 1.2, -0.4], c: "#FFD166" },
  { p: [8.1, 1.9, 0.4], c: "#FF8FAB" },
  { p: [9.2, 2.6, 1.2], c: "#B497FF" },
];

function Obby({ still }: { still: boolean }) {
  const refs = useRef<(THREE.Group | null)[]>([]);
  useFrame(({ clock }) => {
    refs.current.forEach((g, i) => {
      if (g) g.position.y = PADS[i].p[1] + (still ? 0 : Math.sin(clock.elapsedTime * 1.6 + i * 1.2) * 0.12);
    });
  });
  return (
    <>
      {PADS.map((d, i) => (
        <group key={i} ref={(g) => { refs.current[i] = g; }} position={d.p}>
          <Cube s={[1.2, 0.3, 1.2]} c={d.c} />
        </group>
      ))}
    </>
  );
}

// The real R15 bacon avatar (Roblox body parts, Pal Hair), one node per joint; built by the studio's r15_bacon.py.
const BACON_URL = "/models/bacon.glb";
const BACON_SCALE = 0.4;
useGLTF.preload(BACON_URL, false, false);
// Walk in the model's own units (studs), joint heights from the rig. Each foot is placed by two-bone IK:
// on the ground it moves back exactly as fast as the body moves forward, so it never slides or sinks.
const HIP_Y = 2.031, ANKLE_Y = 0.235, THIGH = 0.854, SHIN = 0.942;
const HALF_STEP = 0.8;
const STANCE = 0.55; // share of the cycle a foot is down
const CYCLE = (2 * HALF_STEP) / STANCE; // studs walked per full cycle

function poseLeg(phase: number, drop: number, upper: THREE.Euler, lower: THREE.Euler, foot: THREE.Euler) {
  const u = phase - Math.floor(phase);
  const down = u < STANCE;
  const k = down ? u / STANCE : (u - STANCE) / (1 - STANCE);
  const fwd = down ? HALF_STEP * (1 - 2 * k) : -HALF_STEP * Math.cos(k * Math.PI);
  const lift = down ? 0 : Math.sin(k * Math.PI) * 0.34;
  const dy = HIP_Y - drop - ANKLE_Y - lift;
  const r = Math.min(Math.hypot(fwd, dy), THIGH + SHIN - 1e-3);
  upper.x = -Math.atan2(fwd, dy) - Math.acos((THIGH ** 2 + r ** 2 - SHIN ** 2) / (2 * THIGH * r));
  lower.x = Math.PI - Math.acos((THIGH ** 2 + SHIN ** 2 - r ** 2) / (2 * THIGH * SHIN));
  foot.x = -(upper.x + lower.x) + (down ? 0 : Math.sin(k * 2 * Math.PI) * 0.3); // toe trails, then heel leads
}

function Avatar({ still }: { still: boolean }) {
  const g = useRef<THREE.Group>(null);
  const { scene } = useGLTF(BACON_URL, false, false);
  const { body, j } = useMemo(() => {
    const body = scene.clone(true);
    body.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.material = holo((o.material as THREE.MeshStandardMaterial).clone());
    });
    return { body, j: (n: string) => body.getObjectByName(n)!.rotation };
  }, [scene]);
  useFrame(({ clock }) => {
    const t = still ? 0 : clock.elapsedTime;
    const a = t * WALK_SPEED;
    if (g.current) {
      g.current.position.set(AVATAR_CENTER[0] + Math.sin(a) * WALK_R, 0, AVATAR_CENTER[2] + Math.cos(a) * WALK_R);
      g.current.rotation.y = a + Math.PI / 2;
    }
    if (still) {
      if (g.current) g.current.rotation.y = 0.65; // stands facing the camera
      j("LeftLowerArm").x = j("RightLowerArm").x = -0.15;
      return;
    }
    const phase = (a * WALK_R) / BACON_SCALE / CYCLE;
    const c = phase * Math.PI * 2;
    const s = -Math.cos(c - 0.2); // left leg forward = -1
    const drop = 0.17 + 0.05 * Math.cos(c * 2); // hips lowest when both feet are down
    poseLeg(phase, drop, j("LeftUpperLeg"), j("LeftLowerLeg"), j("LeftFoot"));
    poseLeg(phase + 0.5, drop, j("RightUpperLeg"), j("RightLowerLeg"), j("RightFoot"));
    j("LeftUpperArm").x = -s * 0.55;
    j("RightUpperArm").x = s * 0.55;
    j("LeftLowerArm").x = -0.25 - Math.max(0, s) * 0.35;
    j("RightLowerArm").x = -0.25 - Math.max(0, -s) * 0.35;
    j("UpperTorso").y = s * 0.08;
    j("Head").y = -s * 0.08 + Math.sin(t * 0.7) * 0.25;
    body.position.y = -drop;
  });
  return (
    <group ref={g} scale={BACON_SCALE}>
      <primitive object={body} />
    </group>
  );
}

// A blocked or missing model must not take the whole landing page down.
class Optional extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/* ---------- scanner: sweeping ring + pulse markers ---------- */
const RING_MAT = new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
const RING_GEO = new THREE.TorusGeometry(7, 0.03, 8, 96);
const DISC_GEO = new THREE.CircleGeometry(7, 64);
const PULSE_GEO = new THREE.RingGeometry(0.5, 0.62, 40);

function discTexture() {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 256;
  const x = cv.getContext("2d")!;
  const gr = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, "rgba(158,203,255,0)");
  gr.addColorStop(1, "rgba(158,203,255,0.35)");
  x.fillStyle = gr;
  x.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SPOTS = [
  { pos: [9.2, 3.2, 1.2] as Vec3, ground: 2.77, color: "#B497FF", title: "Obby run", sub: "Hook · 12s", lab: 0.2, rec: 0.34 },
  { pos: [-0.6, 2.2, -0.2] as Vec3, ground: 0.27, color: "#FF5A5F", title: "Boss fight", sub: "Best moment · 14s", lab: 0.24, rec: 0.37 },
  { pos: [1.5, 1.3, 1.8] as Vec3, ground: 0.03, color: "#FFC53D", title: "Coin drop", sub: "Reward moment · 9s", lab: 0.28, rec: 0.4 },
];

function Scanner({ progress, still }: { progress: Progress; still: boolean }) {
  const g = useRef<THREE.Group>(null);
  const pulses = useRef<(THREE.Mesh | null)[]>([]);
  const discMat = useMemo(
    () => new THREE.MeshBasicMaterial({ map: discTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    [],
  );
  const ringMat = useMemo(() => RING_MAT.clone(), []);
  const pulseMats = useMemo(() => SPOTS.map(() => RING_MAT.clone()), []);
  const ringPos = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ clock }) => {
    const p = progress.current;
    const f = (p - 0.14) / 0.18;
    const on = !still && f > 0 && f < 1;
    SCAN.uScanOn.value = 0;
    if (g.current) {
      g.current.visible = on;
      if (on) {
        g.current.position.y = lerp(6, -1.5, smoothstep(f, 0, 1));
        const fade = clamp(Math.min(f, 1 - f) / 0.1, 0, 1);
        ringMat.opacity = 0.9 * fade;
        discMat.opacity = fade;
        SCAN.uScanY.value = g.current.getWorldPosition(ringPos).y;
        SCAN.uScanOn.value = fade;
      }
    }
    const ph = (clock.elapsedTime % 1.2) / 1.2;
    SPOTS.forEach((s, i) => {
      const m = pulses.current[i];
      if (!m) return;
      const act = !still && p >= s.lab && p <= 0.38;
      m.visible = act;
      if (!act) return;
      m.scale.setScalar(1 + 1.4 * ph);
      pulseMats[i].opacity = 0.9 * (1 - ph);
    });
  });
  return (
    <>
      <group ref={g} visible={false}>
        <mesh geometry={RING_GEO} material={ringMat} rotation={[-Math.PI / 2, 0, 0]} />
        <mesh geometry={DISC_GEO} material={discMat} position={[0, -0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} />
      </group>
      {SPOTS.map((s, i) => (
        <mesh key={s.title} ref={(m) => { pulses.current[i] = m; }} geometry={PULSE_GEO} material={pulseMats[i]} position={[s.pos[0], s.ground, s.pos[2]]} rotation={[-Math.PI / 2, 0, 0]} visible={false} />
      ))}
    </>
  );
}

/* ---------- day -> sunset -> night, driven by scroll ---------- */
const duskAt = (p: number) => smoothstep(p, 0.28, 0.36);
const nightAt = (p: number) => smoothstep(p, 0.52, 0.6);
type Tones = readonly [THREE.Color, THREE.Color, THREE.Color];
const tones = (day: string, dusk: string, night: string): Tones => [new THREE.Color(day), new THREE.Color(dusk), new THREE.Color(night)];
const tint = (c: THREE.Color, t: Tones, d: number, n: number) => c.copy(t[0]).lerp(t[1], d).lerp(t[2], n);
const mix3 = (day: number, dusk: number, night: number, d: number, n: number) => lerp(lerp(day, dusk, d), night, n);
const KEY_C = tones("#fff3e0", "#ffb27a", "#7f9cff");
const SKY_C = tones("#e8f0ff", "#ffc9a0", "#4a5a9a");
const GROUND_C = tones("#3a2a1f", "#3a2a1f", "#120f1c");
const RIM_C = tones("#8fb4ff", "#8fb4ff", "#5f7dff");
const CLOUD_C = tones("#ffffff", "#ffd2b0", "#6b7ab8");

function Lights({ progress, still }: { progress: Progress; still: boolean }) {
  const hemi = useRef<THREE.HemisphereLight>(null);
  const key = useRef<THREE.DirectionalLight>(null);
  const rim = useRef<THREE.DirectionalLight>(null);
  const amb = useRef<THREE.AmbientLight>(null);
  useFrame(() => {
    if (!hemi.current || !key.current || !rim.current || !amb.current) return;
    const d = still ? 0 : duskAt(progress.current);
    const n = still ? 0 : nightAt(progress.current);
    tint(hemi.current.color, SKY_C, d, n);
    tint(hemi.current.groundColor, GROUND_C, d, n);
    hemi.current.intensity = mix3(1.1, 0.95, 1.1, d, n);
    tint(key.current.color, KEY_C, d, n);
    key.current.intensity = mix3(2.6, 2.1, 0.9, d, n);
    tint(rim.current.color, RIM_C, d, n);
    rim.current.intensity = mix3(0.9, 0.9, 1.8, d, n);
    amb.current.intensity = mix3(0.55, 0.45, 0.4, d, n);
  });
  return (
    <>
      <hemisphereLight ref={hemi} args={["#e8f0ff", "#3a2a1f", 1.1]} />
      <directionalLight ref={key} color="#fff3e0" intensity={2.6} position={[6, 12, 8]} />
      <directionalLight ref={rim} color="#8fb4ff" intensity={0.9} position={[-8, 5, -8]} />
      <ambientLight ref={amb} intensity={0.55} />
    </>
  );
}

const LAMPS: Vec3[] = [[0, 0, 4.3], [-4.3, 0, 0.8], [0.4, 0, -4.2]];
const BULB_GEO = new THREE.SphereGeometry(0.24, 20, 14);
const BULB_MAT = new THREE.MeshStandardMaterial({ color: "#ffd9a0", emissive: "#ffb347", emissiveIntensity: 2.2 });

function Lamps({ progress, still }: { progress: Progress; still: boolean }) {
  const refs = useRef<(THREE.Group | null)[]>([]);
  const light = useRef<THREE.PointLight>(null);
  useFrame(() => {
    const n = still ? 0 : nightAt(progress.current);
    refs.current.forEach((g) => {
      if (!g) return;
      g.visible = n > 0.001;
      g.scale.setScalar(n);
    });
    // intensity only: toggling the light's visibility would recompile every material
    if (light.current) light.current.intensity = 14 * n;
  });
  return (
    <>
      {LAMPS.map((p, i) => (
        <group key={i} ref={(g) => { refs.current[i] = g; }} position={p} visible={false}>
          <Cube p={[0, 0.45, 0]} s={[0.16, 0.9, 0.16]} c="#4A4A58" />
          <mesh geometry={BULB_GEO} material={BULB_MAT} position={[0, 1.05, 0]} />
        </group>
      ))}
      <pointLight ref={light} color="#ffb347" intensity={0} distance={11} position={[0, 1.6, 4.3]} />
    </>
  );
}

const CLOUD_MAT = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1, transparent: true, opacity: 0.8 });
// x, y, z, width, height, depth: blocky, like the rest of the island
const PUFFS = [[0, 0, 0, 3.4, 0.8, 1.6], [0.35, 0.65, 0, 1.7, 0.7, 1.2], [-1.2, -0.1, 0.5, 1.4, 0.6, 1.1]] as const;
// off = angle from "straight behind the island", so they never drift in front of the boss or avatar
const CLOUDS = [
  { off: -0.85, y: 4.5, r: 11, s: 1 },
  { off: 0.1, y: -1.5, r: 12.5, s: 1.25 },
  { off: 0.9, y: 2.5, r: 11.5, s: 0.8 },
];

function Clouds({ progress, still, layout }: { progress: Progress; still: boolean; layout: "desktop" | "mobile" }) {
  const refs = useRef<(THREE.Group | null)[]>([]);
  useFrame(({ clock, camera }) => {
    const t = still ? 0 : clock.elapsedTime;
    const behind = Math.atan2(camera.position.z, camera.position.x) + Math.PI;
    refs.current.forEach((g, i) => {
      if (!g) return;
      const c = CLOUDS[i];
      g.visible = layout === "desktop" || c.y < 0; // stacked layout: the high ones would sit behind the text
      const a = behind + c.off + Math.sin(t * 0.07 + i * 2.1) * 0.4;
      g.position.set(Math.cos(a) * c.r, c.y + Math.sin(t * 0.3 + i) * 0.2, Math.sin(a) * c.r);
    });
    tint(CLOUD_MAT.color, CLOUD_C, still ? 0 : duskAt(progress.current), still ? 0 : nightAt(progress.current));
  });
  return (
    <>
      {CLOUDS.map((c, i) => (
        <group key={i} ref={(g) => { refs.current[i] = g; }} scale={c.s}>
          {PUFFS.map(([x, y, z, w, h, d], k) => (
            <mesh key={k} geometry={rb(w, h, d)} material={CLOUD_MAT} position={[x, y, z]} />
          ))}
        </group>
      ))}
    </>
  );
}

/* ---------- camera drone (step 2) ---------- */
const DRONE_MAT = new THREE.MeshStandardMaterial({ color: "#2a2c38", roughness: 0.4, metalness: 0.2 });
const ROTOR_GEO = new THREE.CylinderGeometry(0.36, 0.36, 0.02, 24);
const ROTOR_MAT = new THREE.MeshBasicMaterial({ color: "#cfe0ff", transparent: true, opacity: 0.28, depthWrite: false });
const LENS_GEO = new THREE.CylinderGeometry(0.2, 0.22, 0.18, 24).rotateX(Math.PI / 2);
const GLASS_GEO = new THREE.SphereGeometry(0.13, 16, 12);
const GLASS_MAT = new THREE.MeshStandardMaterial({ color: "#3aa8ff", emissive: "#1b5c99", roughness: 0.1, metalness: 0.5 });
const LED_GEO = new THREE.SphereGeometry(0.08, 10, 8);
const LED_MAT = new THREE.MeshBasicMaterial({ color: "#ff3b3b", toneMapped: false });
const BEAM_GEO = new THREE.ConeGeometry(1.3, 4.8, 32, 1, true).translate(0, -2.4, 0).rotateX(-Math.PI / 2); // apex at origin, opens along +z
const BEAM_MAT = new THREE.MeshBasicMaterial({ color: "#bcd8ff", transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
const ARMS: [number, number][] = [[0.65, 0.65], [-0.65, 0.65], [0.65, -0.65], [-0.65, -0.65]];

function Drone({ progress, still, layout }: { progress: Progress; still: boolean; layout: "desktop" | "mobile" }) {
  const g = useRef<THREE.Group>(null);
  const led = useRef<THREE.Mesh>(null);
  const rotors = useRef<(THREE.Group | null)[]>([]);
  useFrame(({ clock }) => {
    if (!g.current || !led.current) return;
    const p = progress.current;
    const k = still ? 0 : smoothstep(p, 0.3, 0.33) * (1 - smoothstep(p, 0.49, 0.52));
    g.current.visible = k > 0.001;
    if (!g.current.visible) return;
    const t = clock.elapsedTime;
    const a = t * 0.5;
    const r = layout === "desktop" ? 6.5 : 4.9; // narrow screens: keep it in frame
    g.current.position.set(Math.cos(a) * r, 4.5 + Math.sin(t * 2.2) * 0.25, Math.sin(a) * r);
    g.current.lookAt(0, 0.5, 0);
    g.current.scale.setScalar(k);
    led.current.visible = (t * 2) % 1 < 0.5;
    rotors.current.forEach((m, i) => {
      if (m) m.rotation.y = t * (i % 2 ? 30 : -30);
    });
  });
  return (
    <group ref={g} visible={false}>
      <mesh geometry={rb(0.9, 0.42, 0.9)} material={DRONE_MAT} />
      {ARMS.map(([x, z], i) => (
        <group key={i}>
          <mesh geometry={rb(0.12, 0.1, 0.95)} material={DRONE_MAT} position={[x / 2, 0.05, z / 2]} rotation={[0, Math.atan2(x, z), 0]} />
          <mesh geometry={rb(0.18, 0.2, 0.18)} material={DRONE_MAT} position={[x, 0.1, z]} />
          <group ref={(m) => { rotors.current[i] = m; }} position={[x, 0.24, z]}>
            <mesh geometry={ROTOR_GEO} material={ROTOR_MAT} />
            <mesh geometry={rb(0.68, 0.025, 0.08)} material={DRONE_MAT} />
          </group>
        </group>
      ))}
      <mesh geometry={LENS_GEO} material={DRONE_MAT} position={[0, -0.04, 0.52]} />
      <mesh geometry={GLASS_GEO} material={GLASS_MAT} position={[0, -0.04, 0.58]} />
      <mesh ref={led} geometry={LED_GEO} material={LED_MAT} position={[0, 0.27, 0.25]} />
      <mesh geometry={BEAM_GEO} material={BEAM_MAT} position={[0, -0.04, 0.65]} />
    </group>
  );
}

/* ---------- DOM overlays (outside Canvas), positioned per frame ---------- */
type Els = { label: (HTMLDivElement | null)[]; rec: (HTMLDivElement | null)[]; timer: (HTMLSpanElement | null)[] };

function Label({ color, title, sub }: { color: string; title: string; sub: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <div style={{ background: "rgba(16,16,20,.82)", border: "1px solid rgba(255,255,255,.14)", borderRadius: 12, padding: "8px 12px", boxShadow: "0 10px 30px rgba(0,0,0,.4)", whiteSpace: "nowrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 700, color: "#fff" }}>
          <span style={{ width: 8, height: 8, borderRadius: 999, background: color }} />
          {title}
        </div>
        <div style={{ fontSize: 11, color: "rgba(255,255,255,.6)", marginTop: 2 }}>{sub}</div>
      </div>
      <div style={{ width: 1, height: 28, background: "linear-gradient(to top, #fff, transparent)" }} />
    </div>
  );
}

const BR = (c: React.CSSProperties): React.CSSProperties => ({ position: "absolute", width: 14, height: 14, borderColor: "#fff", borderStyle: "solid", borderWidth: 0, ...c });
function Viewfinder({ timerRef }: { timerRef: (el: HTMLSpanElement | null) => void }) {
  return (
    <div style={{ position: "relative", width: 88, height: 56, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, color: "#fff", fontSize: 11, fontWeight: 800 }}>
      <i style={BR({ top: 0, left: 0, borderTopWidth: 2, borderLeftWidth: 2 })} />
      <i style={BR({ top: 0, right: 0, borderTopWidth: 2, borderRightWidth: 2 })} />
      <i style={BR({ bottom: 0, left: 0, borderBottomWidth: 2, borderLeftWidth: 2 })} />
      <i style={BR({ bottom: 0, right: 0, borderBottomWidth: 2, borderRightWidth: 2 })} />
      <span style={{ width: 8, height: 8, borderRadius: 999, background: "#EF4444", animation: "rec-blink 1s steps(2) infinite" }} />
      <span>REC <span ref={timerRef}>00:00</span></span>
    </div>
  );
}

const OVERLAY: React.CSSProperties = { position: "absolute", left: 0, top: 0, opacity: 0, pointerEvents: "none", willChange: "transform, opacity" };

/* ---------- camera ---------- */
const A0 = Math.atan2(9, 7);
const KEYS: { p: number; pos: Vec3; look: Vec3 }[] = [
  { p: 0, pos: [15, 11, 19], look: [-2.5, 0.5, 0] },
  { p: 0.15, pos: [17, 15, 21], look: [0, 0.5, 0] },
  { p: 0.3, pos: [17, 15, 21], look: [0, 0.5, 0] },
  { p: 0.48, pos: [23 * Math.cos(A0 + 1.4), 12, 23 * Math.sin(A0 + 1.4)], look: [0, 1, 0] },
  { p: 0.55, pos: [0, 22, 34], look: [0, 2, 0] },
  { p: 1, pos: [0, 19, 30], look: [0, 1.5, 0] },
];

const LERP_TMP = new THREE.Vector3();
function camAt(p: number, pos: THREE.Vector3, look: THREE.Vector3) {
  if (p > 0.3 && p < 0.48) {
    const a = A0 + 1.4 * smoothstep(p, 0.3, 0.48);
    pos.set(23 * Math.cos(a), 12, 23 * Math.sin(a));
    look.set(0, 1, 0);
    return;
  }
  let i = 0;
  while (i < KEYS.length - 2 && p >= KEYS[i + 1].p) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = smoothstep(clamp(p, a.p, b.p), a.p, b.p);
  pos.set(...a.pos).lerp(LERP_TMP.set(...b.pos), t);
  look.set(...a.look).lerp(LERP_TMP.set(...b.look), t);
}

function World({ progress, layout, still, els, onReady }: { progress: Progress; layout: "desktop" | "mobile"; still: boolean; els: Els; onReady: () => void }) {
  // runs after the model has loaded (the Canvas holds the tree back until then), so nothing pops in late
  useEffect(onReady, [onReady]);
  const island = useRef<THREE.Group>(null);
  const cur = useRef({ x: 0, shift: layout === "desktop" ? 0.075 : 0, s: layout === "desktop" ? 0.82 : 0.75, ry: 0, rx: 0, idle: 0, init: false });
  const ptr = useRef({ x: 0, y: 0 });
  const camPos = useMemo(() => new THREE.Vector3(), []);
  const camLook = useMemo(() => new THREE.Vector3(), []);
  const tp = useMemo(() => new THREE.Vector3(), []);
  const tl = useMemo(() => new THREE.Vector3(), []);
  const v = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    if (layout !== "desktop" || still) return;
    const on = (e: PointerEvent) => {
      ptr.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      ptr.current.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener("pointermove", on, { passive: true });
    return () => window.removeEventListener("pointermove", on);
  }, [layout, still]);

  useFrame((state, dt) => {
    dt = Math.min(dt, 0.1);
    const p = progress.current;
    const c = cur.current;
    const desk = layout === "desktop";
    if (!still) c.idle += 0.06 * dt;
    c.x = damp(c.x, 0, 4, dt);
    // blend tied to scroll (same span as the first camera move) so the intro never snaps
    const k = desk ? smoothstep(clamp(p, 0, 0.15), 0, 0.15) : 1;
    c.s = damp(c.s, desk ? 0.82 + 0.18 * k : 0.75, 6, dt);
    c.shift = damp(c.shift, desk ? 0.075 * (1 - k) : 0, 6, dt);
    c.ry = damp(c.ry, ptr.current.x * 0.12, 4, dt);
    c.rx = damp(c.rx, ptr.current.y * 0.06, 4, dt);
    if (island.current) {
      island.current.position.set(c.x, still ? 0 : Math.sin((state.clock.elapsedTime * Math.PI * 2) / 4) * 0.15, 0);
      island.current.scale.setScalar(c.s);
      island.current.rotation.set(c.rx, c.idle + c.ry, 0);
    }
    camAt(p, tp, tl);
    if (!c.init) {
      camPos.copy(tp);
      camLook.copy(tl);
      c.init = true;
    }
    for (const k of ["x", "y", "z"] as const) {
      camPos[k] = damp(camPos[k], tp[k], 4, dt);
      camLook[k] = damp(camLook[k], tl[k], 4, dt);
    }
    state.camera.position.copy(camPos);
    state.camera.lookAt(camLook);
    const { width: vw, height: vh } = state.size;
    // shift the framing right in screen space so the island sits between the hero text and the phones
    if (Math.abs(c.shift) > 0.0005) (state.camera as THREE.PerspectiveCamera).setViewOffset(vw, vh, -c.shift * vw, 0, vw, vh);
    else (state.camera as THREE.PerspectiveCamera).clearViewOffset();
    state.camera.updateMatrixWorld();

    if (!island.current) return;
    island.current.updateMatrixWorld();
    const { width, height } = state.size;
    const sec = Math.floor(state.clock.elapsedTime);
    SPOTS.forEach((s, i) => {
      v.set(...s.pos).applyMatrix4(island.current!.matrixWorld).project(state.camera);
      const x = (v.x * 0.5 + 0.5) * width;
      const y = (-v.y * 0.5 + 0.5) * height;
      const front = v.z < 1 ? 1 : 0;
      const lEl = els.label[i];
      if (lEl) {
        const k = clamp((p - s.lab) / 0.03, 0, 1);
        lEl.style.opacity = String(k * (1 - clamp((p - 0.34) / 0.04, 0, 1)) * front);
        lEl.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-100%) scale(${0.9 + 0.1 * k})`;
      }
      const rEl = els.rec[i];
      if (rEl) {
        const k = clamp((p - s.rec) / 0.03, 0, 1);
        rEl.style.opacity = String(k * (1 - clamp((p - 0.47) / 0.03, 0, 1)) * front);
        rEl.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%)`;
      }
      const tEl = els.timer[i];
      if (tEl && tEl.dataset.s !== String(sec)) {
        tEl.dataset.s = String(sec);
        tEl.textContent = `00:0${(sec + i) % 10}`;
      }
    });
  });

  return (
    <>
      <Lights progress={progress} still={still} />
      <ContactShadows position={[0, -4.2, 0]} opacity={0.45} scale={18} blur={2.8} far={6} />
      <Clouds progress={progress} still={still} layout={layout} />
      <Drone progress={progress} still={still} layout={layout} />
      <group ref={island}>
        <Island />
        <Trees />
        <Boss still={still} />
        <Coins still={still} />
        <Obby still={still} />
        <Optional>
          <Avatar still={still} />
        </Optional>
        <Scanner progress={progress} still={still} />
        <Lamps progress={progress} still={still} />
        <Sparkles count={40} scale={[16, 8, 16]} size={2} speed={still ? 0 : 0.25} opacity={0.5} color="#ffffff" position={[0, 2, 0]} />
      </group>
    </>
  );
}

export default function IslandScene({ progress, layout }: { progress: Progress; layout: "desktop" | "mobile" }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [els] = useState<Els>(() => ({ label: [], rec: [], timer: [] }));
  const [visible, setVisible] = useState(true);
  const [reduce, setReduce] = useState(false);
  const still = useMotionPaused() || reduce;
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduce(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting));
    if (wrap.current) io.observe(wrap.current);
    return () => {
      mq.removeEventListener("change", sync);
      io.disconnect();
    };
  }, []);

  return (
    <div ref={wrap} style={{ position: "absolute", inset: 0, opacity: ready ? 1 : 0, transition: "opacity 300ms ease-out" }}>
      <style>{`@keyframes rec-blink{0%,50%{opacity:1}50.01%,100%{opacity:.1}}`}</style>
      <Canvas
        dpr={layout === "mobile" ? [1, 1.25] : [1, 1.5]} // phones: fewer pixels, less heat
        frameloop={visible ? "always" : "never"}
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance", toneMapping: THREE.NeutralToneMapping }}
        camera={{ fov: 35, position: [12, 9, 14] }}
      >
        <World progress={progress} layout={layout} still={still} els={els} onReady={onReady} />
      </Canvas>
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden" }}>
        {SPOTS.map((s, i) => (
          <div key={s.title}>
            <div ref={(el) => { els.label[i] = el; }} style={{ ...OVERLAY, transformOrigin: "50% 100%" }}>
              <Label color={s.color} title={s.title} sub={s.sub} />
            </div>
            <div ref={(el) => { els.rec[i] = el; }} style={OVERLAY}>
              <Viewfinder timerRef={(el) => { els.timer[i] = el; }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
