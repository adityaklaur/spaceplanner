import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Html, OrbitControls, Stars } from "@react-three/drei";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { EARTH_RADIUS_KM, KM, gmst, positionAt, sampleIndex, sunDirection, temeToWorld } from "../astro";
import { clock, satColor } from "../clock";
import type { Pair, Scenario } from "../types";

const R = EARTH_RADIUS_KM * KM;

// ── Shaders ─────────────────────────────────────────────────────────────────

const earthVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vUv = uv;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosW = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const earthFrag = /* glsl */ `
  uniform sampler2D uDay;
  uniform sampler2D uNight;
  uniform sampler2D uSpec;
  uniform vec3 uSun;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(cameraPosition - vPosW);
    float d = dot(N, uSun);
    float dayMix = smoothstep(-0.12, 0.22, d);

    vec3 day = texture2D(uDay, vUv).rgb;
    vec3 night = texture2D(uNight, vUv).rgb;
    vec3 dayLit = day * (0.06 + 1.1 * max(d, 0.0));
    vec3 nightLit = night * vec3(1.0, 0.78, 0.5) * 2.2 + day * 0.015;
    vec3 col = mix(nightLit, dayLit, dayMix);

    float water = texture2D(uSpec, vUv).r;
    vec3 H = normalize(uSun + V);
    col += vec3(0.7, 0.82, 1.0) * pow(max(dot(N, H), 0.0), 420.0) * water * 0.16 * dayMix;

    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col += vec3(0.25, 0.55, 1.0) * fres * 0.5 * smoothstep(-0.25, 0.45, d);
    col += vec3(1.0, 0.42, 0.12) * exp(-d * d * 160.0) * 0.04;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const atmoVert = /* glsl */ `
  varying vec3 vNormalV;
  varying vec3 vNormalW;
  void main() {
    vNormalV = normalize(normalMatrix * normal);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const atmoFrag = /* glsl */ `
  uniform vec3 uSun;
  varying vec3 vNormalV;
  varying vec3 vNormalW;
  void main() {
    float intensity = pow(max(0.0, 0.68 - dot(vNormalV, vec3(0.0, 0.0, 1.0))), 2.6);
    float lit = 0.18 + 0.95 * smoothstep(-0.45, 0.55, dot(vNormalW, uSun));
    vec3 col = mix(vec3(0.20, 0.45, 1.0), vec3(0.45, 0.8, 1.0), lit) * intensity * lit * 2.2;
    gl_FragColor = vec4(col, intensity);
  }
`;

const orbitVert = /* glsl */ `
  attribute float aTime;
  uniform float uTime;
  uniform float uTrail;
  varying float vTrail;
  varying float vFuture;
  void main() {
    float dt = uTime - aTime;
    vTrail = (dt >= 0.0 && dt <= uTrail) ? 1.0 - dt / uTrail : 0.0;
    vFuture = dt < 0.0 ? 1.0 : 0.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const orbitFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uBase;
  uniform float uBoost;
  varying float vTrail;
  varying float vFuture;
  void main() {
    float a = uBase * (0.45 + 0.55 * vFuture) + pow(vTrail, 1.6) * uBoost;
    gl_FragColor = vec4(uColor * (1.0 + vTrail * 0.6), a);
  }
`;

// ── Sprite textures (generated once) ───────────────────────────────────────

function radialTexture(stops: [number, string][], size = 128) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => grad.addColorStop(o, col));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const glowTex = radialTexture([
  [0, "rgba(255,255,255,1)"],
  [0.18, "rgba(255,255,255,0.95)"],
  [0.32, "rgba(255,255,255,0.35)"],
  [1, "rgba(255,255,255,0)"],
]);

const ringTex = radialTexture([
  [0, "rgba(255,255,255,0)"],
  [0.62, "rgba(255,255,255,0)"],
  [0.72, "rgba(255,255,255,1)"],
  [0.8, "rgba(255,255,255,0.15)"],
  [1, "rgba(255,255,255,0)"],
]);

// ── Earth ──────────────────────────────────────────────────────────────────

function Earth({ epochJd, earthRef }: { epochJd: number; earthRef: React.RefObject<THREE.Mesh | null> }) {
  const [day, night, spec] = useLoader(THREE.TextureLoader, [
    "/textures/earth-blue-marble.jpg",
    "/textures/earth-night.jpg",
    "/textures/earth-water.png",
  ]);
  const gl = useThree((s) => s.gl);
  useMemo(() => {
    [day, night].forEach((t) => (t.colorSpace = THREE.SRGBColorSpace));
    [day, night, spec].forEach((t) => (t.anisotropy = gl.capabilities.getMaxAnisotropy()));
  }, [day, night, spec, gl]);

  const earthMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uDay: { value: day },
          uNight: { value: night },
          uSpec: { value: spec },
          uSun: { value: new THREE.Vector3(1, 0, 0) },
        },
        vertexShader: earthVert,
        fragmentShader: earthFrag,
      }),
    [day, night, spec],
  );
  const atmoMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uSun: { value: new THREE.Vector3(1, 0, 0) } },
        vertexShader: atmoVert,
        fragmentShader: atmoFrag,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  const group = useRef<THREE.Group>(null);
  useFrame(() => {
    const jd = epochJd + clock.t / 86400;
    if (group.current) group.current.rotation.y = gmst(jd);
    const [sx, sy, sz] = sunDirection(jd);
    const sun = new THREE.Vector3(...temeToWorld(sx, sy, sz)).normalize();
    earthMat.uniforms.uSun.value.copy(sun);
    atmoMat.uniforms.uSun.value.copy(sun);
  });

  return (
    <>
      <group ref={group}>
        <mesh ref={earthRef} material={earthMat}>
          <sphereGeometry args={[R, 128, 96]} />
        </mesh>
      </group>
      <mesh material={atmoMat} scale={1.045}>
        <sphereGeometry args={[R, 96, 64]} />
      </mesh>
    </>
  );
}

// ── Orbits & satellites ────────────────────────────────────────────────────

function OrbitLine({
  points,
  times,
  color,
  emphasis,
}: {
  points: (number | null)[];
  times: number[];
  color: string;
  emphasis: "normal" | "selected" | "dim";
}) {
  const line = useMemo(() => {
    const pos: number[] = [];
    const t: number[] = [];
    for (let i = 0; i < times.length; i++) {
      const x = points[i * 3], y = points[i * 3 + 1], z = points[i * 3 + 2];
      if (x == null || y == null || z == null) continue;
      pos.push(...temeToWorld(x, y, z));
      t.push(times[i]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("aTime", new THREE.Float32BufferAttribute(t, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uTrail: { value: 1200 },
        uColor: { value: new THREE.Color(color) },
        uBase: { value: 0.3 },
        uBoost: { value: 0.9 },
      },
      vertexShader: orbitVert,
      fragmentShader: orbitFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Line(geo, mat);
  }, [points, times, color]);

  useEffect(() => () => {
    line.geometry.dispose();
    (line.material as THREE.Material).dispose();
  }, [line]);

  useFrame(() => {
    const u = (line.material as THREE.ShaderMaterial).uniforms;
    u.uTime.value = clock.t;
    u.uBase.value = emphasis === "selected" ? 0.75 : emphasis === "dim" ? 0.07 : 0.28;
    u.uBoost.value = emphasis === "dim" ? 0.25 : 1.0;
  });

  return <primitive object={line} />;
}

function SatelliteMarker({
  scenario,
  index,
  selected,
  dim,
  earthRef,
  onSelect,
  showLabel,
  extra,
}: {
  scenario: Scenario;
  index: number;
  extra: number;
  selected: boolean;
  dim: boolean;
  earthRef: React.RefObject<THREE.Mesh | null>;
  onSelect: (i: number) => void;
  showLabel: boolean;
}) {
  const sat = scenario.satellites[index];
  const group = useRef<THREE.Group>(null);
  const sprite = useRef<THREE.Sprite>(null);
  const color = satColor(index);

  useFrame(({ clock: three }) => {
    const fi = sampleIndex(scenario.times_s, clock.t);
    const p = positionAt(sat, fi);
    if (!group.current) return;
    group.current.visible = !!p;
    if (p) group.current.position.set(...temeToWorld(...p));
    if (sprite.current) {
      const pulse = selected ? 1 + 0.25 * Math.sin(three.elapsedTime * 4) : 1;
      const s = (selected ? 0.07 : 0.045) * pulse;
      sprite.current.scale.set(s, s, 1);
    }
  });

  return (
    <group ref={group}>
      <sprite
        ref={sprite}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(index);
        }}
        onPointerOver={() => (document.body.style.cursor = "pointer")}
        onPointerOut={() => (document.body.style.cursor = "")}
      >
        <spriteMaterial
          map={glowTex}
          color={color}
          sizeAttenuation={false}
          transparent
          opacity={dim ? 0.35 : 1}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </sprite>
      {showLabel && (
        <Html
          center
          occlude={[earthRef as React.RefObject<THREE.Object3D>]}
          style={{ pointerEvents: "none" }}
          zIndexRange={[20, 0]}
        >
          <div
            className={`sat-label${selected ? " is-selected" : ""}${dim ? " is-dim" : ""}`}
            style={{ "--c": color } as React.CSSProperties}
          >
            {sat.name}
            {extra > 0 && <span className="extra"> +{extra}</span>}
          </div>
        </Html>
      )}
    </group>
  );
}

/** Live line between the two objects of the selected pair + a TCA beacon. */
function PairLink({ scenario, pair }: { scenario: Scenario; pair: Pair }) {
  const a = scenario.satellites[pair.a];
  const b = scenario.satellites[pair.b];
  const line = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(6), 3));
    const mat = new THREE.LineDashedMaterial({
      color: "#ffffff",
      dashSize: 0.18,
      gapSize: 0.12,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    return new THREE.Line(geo, mat);
  }, []);
  useEffect(() => () => {
    line.geometry.dispose();
    (line.material as THREE.Material).dispose();
  }, [line]);

  const tcaPos = useMemo(() => {
    const fi = sampleIndex(scenario.times_s, pair.time_to_closest_s);
    const pa = positionAt(a, fi);
    const pb = positionAt(b, fi);
    if (!pa || !pb) return null;
    return temeToWorld((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2);
  }, [scenario, pair, a, b]);

  const ring = useRef<THREE.Sprite>(null);
  const near = pair.flagged ? "#ff4d6d" : pair.co_located ? "#7dff9b" : "#5ee6ff";

  useFrame(({ clock: three }) => {
    const fi = sampleIndex(scenario.times_s, clock.t);
    const pa = positionAt(a, fi);
    const pb = positionAt(b, fi);
    const attr = line.geometry.getAttribute("position") as THREE.BufferAttribute;
    line.visible = !!(pa && pb);
    if (pa && pb) {
      attr.setXYZ(0, ...temeToWorld(...pa));
      attr.setXYZ(1, ...temeToWorld(...pb));
      attr.needsUpdate = true;
      line.computeLineDistances();
      line.geometry.computeBoundingSphere();
      const range = Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
      (line.material as THREE.LineDashedMaterial).color.set(range <= scenario.threshold_km ? "#ff4d6d" : near);
    }
    if (ring.current) {
      const ph = (three.elapsedTime % 1.6) / 1.6;
      const s = 0.05 + ph * 0.09;
      ring.current.scale.set(s, s, 1);
      (ring.current.material as THREE.SpriteMaterial).opacity = 1 - ph;
    }
  });

  return (
    <>
      <primitive object={line} />
      {tcaPos && (
        <group position={tcaPos}>
          <sprite ref={ring}>
            <spriteMaterial map={ringTex} color={near} sizeAttenuation={false} transparent depthWrite={false} />
          </sprite>
          <Html center style={{ pointerEvents: "none" }} zIndexRange={[30, 0]}>
            <div className="tca-tag" style={{ "--c": near } as React.CSSProperties}>TCA</div>
          </Html>
        </group>
      )}
    </>
  );
}

// ── Camera behaviour ───────────────────────────────────────────────────────

function CameraRig({
  scenario,
  followIndex,
}: {
  scenario: Scenario;
  followIndex: number | null;
}) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as OrbitControlsImpl | null;

  // Frame the whole constellation whenever a new scenario loads.
  useEffect(() => {
    let maxR = 0;
    for (const s of scenario.satellites) {
      const t = s.track?.teme ?? [];
      for (let i = 0; i < t.length; i += 3) {
        const x = t[i], y = t[i + 1], z = t[i + 2];
        if (x != null && y != null && z != null) maxR = Math.max(maxR, Math.hypot(x, y, z));
      }
    }
    const dist = Math.max(19, maxR * KM * 2.3);
    const dir = camera.position.clone().normalize();
    if (dir.lengthSq() < 0.5) dir.set(0.35, 0.45, 1).normalize();
    camera.position.copy(dir.multiplyScalar(dist));
    if (controls) {
      controls.target.set(0, 0, 0);
      controls.maxDistance = Math.max(80, dist * 3);
      controls.update();
    }
  }, [scenario, camera, controls]);

  const prev = useRef(new THREE.Vector3());
  useFrame(() => {
    if (!controls) return;
    const desired = new THREE.Vector3();
    if (followIndex != null) {
      const sat = scenario.satellites[followIndex];
      const p = sat && positionAt(sat, sampleIndex(scenario.times_s, clock.t));
      if (p) desired.set(...temeToWorld(...p));
    }
    const cur = controls.target.clone();
    const next = cur.clone().lerp(desired, followIndex != null ? 0.12 : 0.06);
    const delta = next.clone().sub(cur);
    controls.target.copy(next);
    camera.position.add(delta);
    prev.current.copy(next);
  });
  return null;
}

// ── Public component ───────────────────────────────────────────────────────

export interface GlobeProps {
  scenario: Scenario;
  selectedSat: number | null;
  selectedPair: Pair | null;
  follow: boolean;
  showLabels: boolean;
  onSelectSat: (i: number | null) => void;
}

export default function Globe({ scenario, selectedSat, selectedPair, follow, showLabels, onSelectSat }: GlobeProps) {
  const earthRef = useRef<THREE.Mesh>(null);
  // Docked objects share one position: label the group once ("ISS (ZARYA) +2").
  const { hiddenLabels, extraCount } = useMemo(() => {
    const parent = new Map<number, number>();
    const find = (i: number): number => (parent.has(i) && parent.get(i) !== i ? find(parent.get(i)!) : i);
    for (const p of scenario.pairs) {
      if (!p.co_located || p.miss_distance_km > 5) continue;
      const ra = find(p.a), rb = find(p.b);
      if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb));
    }
    const hidden = new Set<number>();
    const extra = new Map<number, number>();
    scenario.satellites.forEach((s) => {
      const r = find(s.index);
      if (r !== s.index) {
        hidden.add(s.index);
        extra.set(r, (extra.get(r) ?? 0) + 1);
      }
    });
    return { hiddenLabels: hidden, extraCount: extra };
  }, [scenario]);
  const focus = new Set<number>();
  if (selectedSat != null) focus.add(selectedSat);
  if (selectedPair) {
    focus.add(selectedPair.a);
    focus.add(selectedPair.b);
  }

  return (
    <Canvas
      className="globe-canvas"
      camera={{ position: [8, 9, 20], fov: 42, near: 0.05, far: 2000 }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      onPointerMissed={() => onSelectSat(null)}
    >
      <Stars radius={400} depth={120} count={7000} factor={5} saturation={0.4} fade speed={0.4} />
      <Earth epochJd={scenario.epoch_jd} earthRef={earthRef} />
      {scenario.satellites.map((s) =>
        s.track ? (
          <OrbitLine
            key={`o-${scenario.epoch}-${s.index}`}
            points={s.track.teme}
            times={scenario.times_s}
            color={satColor(s.index)}
            emphasis={focus.size === 0 ? "normal" : focus.has(s.index) ? "selected" : "dim"}
          />
        ) : null,
      )}
      {scenario.satellites.map((s) =>
        s.track ? (
          <SatelliteMarker
            key={`m-${scenario.epoch}-${s.index}`}
            scenario={scenario}
            index={s.index}
            selected={focus.has(s.index)}
            dim={focus.size > 0 && !focus.has(s.index)}
            earthRef={earthRef}
            onSelect={onSelectSat}
            showLabel={focus.has(s.index) || (showLabels && !hiddenLabels.has(s.index))}
            extra={focus.has(s.index) ? 0 : extraCount.get(s.index) ?? 0}
          />
        ) : null,
      )}
      {selectedPair && <PairLink scenario={scenario} pair={selectedPair} />}
      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        rotateSpeed={0.5}
        zoomSpeed={0.8}
        minDistance={R * 1.25}
        enablePan={false}
      />
      <CameraRig scenario={scenario} followIndex={follow ? selectedSat : null} />
    </Canvas>
  );
}
