import * as THREE from 'three';
import type { VideoSceneSpec } from '../videoScriptSchema';

// বাংলা মন্তব্য: SupremeAI ৩ডি সিন বিল্ডার ও ক্যামেরা কোরিওগ্রাফি মডিউল (≤ 1,000 লাইন মডুলার ইঞ্জিন আর্কিটেকচার)।

const _dummy = new THREE.Object3D();
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _colorA = new THREE.Color();
const _colorB = new THREE.Color();
const _colorC = new THREE.Color();

export function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

export function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

export function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createHexShape(radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

function createHollowHexShape(outerR: number, innerR: number): THREE.Shape {
  const shape = createHexShape(outerR);
  const hole = new THREE.Path();
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    const x = Math.cos(angle) * innerR;
    const y = Math.sin(angle) * innerR;
    if (i === 0) hole.moveTo(x, y);
    else hole.lineTo(x, y);
  }
  hole.closePath();
  shape.holes.push(hole);
  return shape;
}

function seededRandom(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export interface ShardDatum {
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  scale: number;
  phase: number;
}

export interface NodeDatum {
  basePos: THREE.Vector3;
  orbitRadius: number;
  orbitSpeed: number;
  phase: number;
  scale: number;
}

export interface ModularBlockDatum {
  gridX: number;
  gridY: number;
  ringDist: number;
  phase: number;
}

export interface Scene3DStage {
  rootGroup: THREE.Group;
  emblemGroup: THREE.Group;
  shardMesh: THREE.InstancedMesh;
  shardData: ShardDatum[];
  neuralGroup: THREE.Group;
  neuralNodesMesh: THREE.InstancedMesh;
  neuralNodeData: NodeDatum[];
  neuralLines: THREE.LineSegments;
  agentsGroup: THREE.Group;
  agentNodes: THREE.Group[];
  memoryHelixMesh: THREE.InstancedMesh;
  modularGroup: THREE.Group;
  modularBlocksMesh: THREE.InstancedMesh;
  modularBlockData: ModularBlockDatum[];
  modularRings: THREE.Mesh[];
  globeGroup: THREE.Group;
  globePointsMesh: THREE.InstancedMesh;
  globeArcs: THREE.Mesh[];
  starfieldMesh: THREE.InstancedMesh;
  keyLight: THREE.DirectionalLight;
  rimLight: THREE.PointLight;
  violetLight: THREE.PointLight;
  hemiLight: THREE.HemisphereLight;
  fog: THREE.FogExp2;
  dispose: () => void;
}

export function createScene3DStage(scene: THREE.Scene, isSoftwareGl: boolean): Scene3DStage {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(resource: T): T => {
    disposables.push(resource);
    return resource;
  };

  scene.background = new THREE.Color('#030712');
  const fog = new THREE.FogExp2('#030712', 0.048);
  scene.fog = fog;

  const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x090d1f, 0.75);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xe0f2fe, 2.2);
  keyLight.position.set(6, 9, 10);
  scene.add(keyLight);

  const rimLight = new THREE.PointLight(0x38bdf8, 18, 36, 1.8);
  rimLight.position.set(-5.5, 3.2, 4.5);
  scene.add(rimLight);

  const violetLight = new THREE.PointLight(0x8b5cf6, 14, 34, 1.8);
  violetLight.position.set(5.5, -3.5, 3.5);
  scene.add(violetLight);

  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  // Starfield
  const starCount = 160;
  const starGeo = track(new THREE.OctahedronGeometry(0.035, 0));
  const starMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xbfe9ff,
      transparent: true,
      opacity: 0.72,
    })
  );
  const starfieldMesh = new THREE.InstancedMesh(starGeo, starMat, starCount);
  starfieldMesh.frustumCulled = false;
  for (let i = 0; i < starCount; i += 1) {
    const r = 8 + seededRandom(i * 3.1) * 26;
    const theta = seededRandom(i * 7.7) * Math.PI * 2;
    const phi = Math.acos(2 * seededRandom(i * 11.3) - 1);
    _dummy.position.set(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.cos(phi),
      -4 - seededRandom(i * 13.7) * 24
    );
    _dummy.scale.setScalar(0.5 + seededRandom(i * 17.9) * 1.4);
    _dummy.rotation.set(0, 0, 0);
    _dummy.updateMatrix();
    starfieldMesh.setMatrixAt(i, _dummy.matrix);
  }
  starfieldMesh.instanceMatrix.needsUpdate = true;
  rootGroup.add(starfieldMesh);

  // Brand Emblem
  const emblemGroup = new THREE.Group();
  const outerGeo = track(
    new THREE.ExtrudeGeometry(createHollowHexShape(1.55, 1.24), {
      depth: 0.24,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.04,
      bevelSegments: 3,
    })
  );
  outerGeo.center();
  const outerMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0f172a,
      metalness: 0.92,
      roughness: 0.16,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
    })
  );
  emblemGroup.add(new THREE.Mesh(outerGeo, outerMat));

  const innerGeo = track(
    new THREE.ExtrudeGeometry(createHollowHexShape(0.98, 0.78), {
      depth: 0.18,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.03,
      bevelSegments: 2,
    })
  );
  innerGeo.center();
  const innerMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      metalness: 0.25,
      roughness: 0.1,
      clearcoat: 1,
      emissive: 0x22d3ee,
      emissiveIntensity: 1.15,
      transparent: true,
      opacity: 0.88,
    })
  );
  emblemGroup.add(new THREE.Mesh(innerGeo, innerMat));

  const glassGeo = track(
    new THREE.ExtrudeGeometry(createHexShape(0.76), { depth: 0.06, bevelEnabled: false })
  );
  glassGeo.center();
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x1d4ed8,
      metalness: 0.1,
      roughness: 0.08,
      transmission: isSoftwareGl ? 0 : 0.72,
      ior: 1.55,
      thickness: 0.8,
      transparent: true,
      opacity: isSoftwareGl ? 0.34 : 0.82,
      depthWrite: false,
    })
  );
  emblemGroup.add(new THREE.Mesh(glassGeo, glassMat));

  const coreGeo = track(new THREE.OctahedronGeometry(0.32, 1));
  const coreMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x38bdf8,
      emissiveIntensity: 2.2,
      roughness: 0.12,
      metalness: 0.4,
    })
  );
  emblemGroup.add(new THREE.Mesh(coreGeo, coreMat));

  const haloGeo = track(new THREE.TorusGeometry(1.92, 0.018, 12, 72));
  const haloMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.2,
      roughness: 0.2,
      metalness: 0.85,
    })
  );
  emblemGroup.add(new THREE.Mesh(haloGeo, haloMat));

  const pinGeo = track(new THREE.CylinderGeometry(0.04, 0.04, 0.36, 8));
  const pinMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.9,
      roughness: 0.2,
      emissive: 0x6366f1,
      emissiveIntensity: 0.35,
    })
  );
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    const pin = new THREE.Mesh(pinGeo, pinMat);
    pin.position.set(Math.cos(angle) * 1.4, Math.sin(angle) * 1.4, 0);
    pin.rotation.x = Math.PI / 2;
    emblemGroup.add(pin);
  }
  rootGroup.add(emblemGroup);

  // Fragmented Shards
  const shardCount = 42;
  const shardGeo = track(
    new THREE.ExtrudeGeometry(createHexShape(0.42), {
      depth: 0.05,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 2,
    })
  );
  shardGeo.center();
  const shardMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x1e293b,
      metalness: 0.65,
      roughness: 0.18,
      clearcoat: 0.9,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.85,
    })
  );
  const shardMesh = new THREE.InstancedMesh(shardGeo, shardMat, shardCount);
  shardMesh.frustumCulled = false;
  const shardData: ShardDatum[] = [];
  for (let i = 0; i < shardCount; i += 1) {
    const angle = (i / shardCount) * Math.PI * 2 + seededRandom(i * 4.2) * 0.6;
    const spreadR = 2.6 + seededRandom(i * 5.7) * 4.4;
    const startPos = new THREE.Vector3(
      Math.cos(angle) * spreadR,
      (seededRandom(i * 8.3) - 0.5) * 8.2,
      (seededRandom(i * 9.9) - 0.5) * 5.0
    );
    const ringAngle = (i / shardCount) * Math.PI * 2;
    const targetR = 1.65 + (i % 3) * 0.42;
    const targetPos = new THREE.Vector3(
      Math.cos(ringAngle) * targetR,
      Math.sin(ringAngle) * targetR,
      ((i % 5) - 2) * 0.18
    );
    shardData.push({
      startPos,
      targetPos,
      rotSpeed: new THREE.Vector3(
        (seededRandom(i * 2.1) - 0.5) * 1.4,
        (seededRandom(i * 3.7) - 0.5) * 1.4,
        (seededRandom(i * 6.5) - 0.5) * 1.2
      ),
      scale: 0.55 + seededRandom(i * 12.1) * 0.85,
      phase: seededRandom(i * 14.3) * Math.PI * 2,
    });
    _colorA.setHex(i % 3 === 0 ? 0x38bdf8 : i % 3 === 1 ? 0x6366f1 : 0x1e3a8a);
    shardMesh.setColorAt(i, _colorA);
  }
  if (shardMesh.instanceColor) shardMesh.instanceColor.needsUpdate = true;
  rootGroup.add(shardMesh);

  // Neural Constellation
  const neuralGroup = new THREE.Group();
  const nodeCount = 96;
  const nodeGeo = track(new THREE.IcosahedronGeometry(0.085, 1));
  const nodeMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.6,
      roughness: 0.2,
      metalness: 0.5,
    })
  );
  const neuralNodesMesh = new THREE.InstancedMesh(nodeGeo, nodeMat, nodeCount);
  neuralNodesMesh.frustumCulled = false;
  const neuralNodeData: NodeDatum[] = [];
  for (let i = 0; i < nodeCount; i += 1) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / nodeCount);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const radius = 2.0 + seededRandom(i * 6.1) * 2.4;
    const basePos = new THREE.Vector3(
      radius * Math.sin(phi) * Math.cos(theta),
      radius * Math.cos(phi) * 1.25,
      radius * Math.sin(phi) * Math.sin(theta)
    );
    neuralNodeData.push({
      basePos,
      orbitRadius: 0.14 + seededRandom(i * 9.3) * 0.28,
      orbitSpeed: 0.5 + seededRandom(i * 11.7) * 1.1,
      phase: seededRandom(i * 15.1) * Math.PI * 2,
      scale: 0.65 + seededRandom(i * 19.3) * 0.9,
    });
    _colorB.setHex(i % 4 === 0 ? 0xa78bfa : 0x38bdf8);
    neuralNodesMesh.setColorAt(i, _colorB);
  }
  if (neuralNodesMesh.instanceColor) neuralNodesMesh.instanceColor.needsUpdate = true;
  neuralGroup.add(neuralNodesMesh);

  const linePositions: number[] = [];
  for (let i = 0; i < nodeCount; i += 1) {
    const a = neuralNodeData[i].basePos;
    let connections = 0;
    for (let j = i + 1; j < nodeCount && connections < 3; j += 1) {
      const b = neuralNodeData[j].basePos;
      if (a.distanceTo(b) < 2.15) {
        linePositions.push(a.x, a.y, a.z, b.x, b.y, b.z);
        connections += 1;
      }
    }
  }
  const lineGeo = track(new THREE.BufferGeometry());
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
  const lineMat = track(
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.36 })
  );
  const neuralLines = new THREE.LineSegments(lineGeo, lineMat);
  neuralGroup.add(neuralLines);
  rootGroup.add(neuralGroup);

  // Collaborative Agents
  const agentsGroup = new THREE.Group();
  const agentNodes: THREE.Group[] = [];
  const agentColors = [0x38bdf8, 0x22d3ee, 0x60a5fa, 0x818cf8, 0xa78bfa];
  const bodyGeo = track(new THREE.OctahedronGeometry(0.38, 1));
  const ringGeo = track(new THREE.TorusGeometry(0.56, 0.028, 10, 42));
  const crownGeo = track(new THREE.CylinderGeometry(0.08, 0.14, 0.24, 6));

  for (let i = 0; i < 5; i += 1) {
    const ag = new THREE.Group();
    const accent = agentColors[i];
    const bodyMat = track(
      new THREE.MeshPhysicalMaterial({
        color: 0x0f172a,
        metalness: 0.85,
        roughness: 0.16,
        clearcoat: 1,
        emissive: accent,
        emissiveIntensity: 0.72,
      })
    );
    ag.add(new THREE.Mesh(bodyGeo, bodyMat));

    const ringMat = track(
      new THREE.MeshStandardMaterial({
        color: accent,
        emissive: accent,
        emissiveIntensity: 1.4,
        metalness: 0.7,
        roughness: 0.2,
      })
    );
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI / 2.6;
    ag.add(ring);

    const crown = new THREE.Mesh(crownGeo, ringMat);
    crown.position.y = 0.42;
    ag.add(crown);

    agentNodes.push(ag);
    agentsGroup.add(ag);
  }

  const helixGeo = track(new THREE.BoxGeometry(0.16, 0.05, 0.16));
  const helixMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x0284c7,
      emissiveIntensity: 1.1,
      metalness: 0.6,
      roughness: 0.22,
    })
  );
  const memoryHelixMesh = new THREE.InstancedMesh(helixGeo, helixMat, 60);
  memoryHelixMesh.frustumCulled = false;
  agentsGroup.add(memoryHelixMesh);
  rootGroup.add(agentsGroup);

  // Modular Architecture
  const modularGroup = new THREE.Group();
  const blockGeo = track(
    new THREE.ExtrudeGeometry(createHexShape(0.36), {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 2,
    })
  );
  blockGeo.center();
  const blockMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x172554,
      metalness: 0.82,
      roughness: 0.2,
      clearcoat: 0.9,
      emissive: 0x3b82f6,
      emissiveIntensity: 0.55,
    })
  );
  const cols = 7;
  const rows = 9;
  const modularBlocksMesh = new THREE.InstancedMesh(blockGeo, blockMat, cols * rows);
  modularBlocksMesh.frustumCulled = false;
  const modularBlockData: ModularBlockDatum[] = [];
  let idx = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const gx = (c - (cols - 1) / 2) * 0.82 + (r % 2 === 0 ? 0 : 0.41);
      const gy = (r - (rows - 1) / 2) * 0.72;
      modularBlockData.push({
        gridX: gx,
        gridY: gy,
        ringDist: Math.hypot(gx, gy),
        phase: seededRandom(idx * 5.3) * Math.PI * 2,
      });
      _colorC.setHex(idx % 3 === 0 ? 0x60a5fa : idx % 3 === 1 ? 0x818cf8 : 0x38bdf8);
      modularBlocksMesh.setColorAt(idx, _colorC);
      idx += 1;
    }
  }
  if (modularBlocksMesh.instanceColor) modularBlocksMesh.instanceColor.needsUpdate = true;
  modularGroup.add(modularBlocksMesh);

  const modularRings: THREE.Mesh[] = [];
  const ringRadii = [1.85, 2.55, 3.25];
  for (let i = 0; i < ringRadii.length; i += 1) {
    const rGeo = track(new THREE.TorusGeometry(ringRadii[i], 0.022, 12, 84));
    const rMat = track(
      new THREE.MeshStandardMaterial({
        color: i === 1 ? 0xa78bfa : 0x38bdf8,
        emissive: i === 1 ? 0x8b5cf6 : 0x0ea5e9,
        emissiveIntensity: 1.3,
        metalness: 0.8,
        roughness: 0.2,
        transparent: true,
        opacity: 0.8,
      })
    );
    const ring = new THREE.Mesh(rGeo, rMat);
    modularRings.push(ring);
    modularGroup.add(ring);
  }
  rootGroup.add(modularGroup);

  // Planetary Globe
  const globeGroup = new THREE.Group();
  const radius = 2.65;
  const sphereGeo = track(new THREE.SphereGeometry(radius, 36, 28));
  const sphereMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b1a3d,
      metalness: 0.35,
      roughness: 0.22,
      clearcoat: 1.0,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.86,
    })
  );
  globeGroup.add(new THREE.Mesh(sphereGeo, sphereMat));

  const wireGeo = track(new THREE.IcosahedronGeometry(radius + 0.03, 3));
  const wireMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.22,
    })
  );
  globeGroup.add(new THREE.Mesh(wireGeo, wireMat));

  const globeHaloGeo = track(new THREE.TorusGeometry(radius + 0.35, 0.024, 12, 96));
  const globeHaloMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.7,
      roughness: 0.2,
      metalness: 0.6,
    })
  );
  const globeHalo = new THREE.Mesh(globeHaloGeo, globeHaloMat);
  globeHalo.rotation.x = Math.PI / 2.8;
  globeGroup.add(globeHalo);

  const pointCount = 150;
  const pGeo = track(new THREE.SphereGeometry(0.045, 6, 6));
  const pMat = track(new THREE.MeshBasicMaterial({ color: 0xe0f2fe }));
  const globePointsMesh = new THREE.InstancedMesh(pGeo, pMat, pointCount);
  globePointsMesh.frustumCulled = false;
  for (let i = 0; i < pointCount; i += 1) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / pointCount);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    _dummy.position.set(
      (radius + 0.06) * Math.sin(phi) * Math.cos(theta),
      (radius + 0.06) * Math.cos(phi),
      (radius + 0.06) * Math.sin(phi) * Math.sin(theta)
    );
    _dummy.scale.setScalar(0.6 + seededRandom(i * 4.9) * 1.1);
    _dummy.rotation.set(0, 0, 0);
    _dummy.updateMatrix();
    globePointsMesh.setMatrixAt(i, _dummy.matrix);
  }
  globePointsMesh.instanceMatrix.needsUpdate = true;
  globeGroup.add(globePointsMesh);

  const globeArcs: THREE.Mesh[] = [];
  for (let i = 0; i < 6; i += 1) {
    const startAngle = (i / 6) * Math.PI * 2;
    const midAngle = startAngle + 0.9;
    const endAngle = startAngle + 1.8;
    const yTilt = (i % 2 === 0 ? 1 : -1) * (0.6 + (i % 3) * 0.45);
    const p0 = new THREE.Vector3(
      Math.cos(startAngle) * radius,
      yTilt * 0.6,
      Math.sin(startAngle) * radius
    );
    const p1 = new THREE.Vector3(
      Math.cos(midAngle) * (radius + 1.15),
      yTilt * 1.2,
      Math.sin(midAngle) * (radius + 1.15)
    );
    const p2 = new THREE.Vector3(
      Math.cos(endAngle) * radius,
      -yTilt * 0.5,
      Math.sin(endAngle) * radius
    );
    const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
    const tubeGeo = track(new THREE.TubeGeometry(curve, 32, 0.016, 6, false));
    const tubeMat = track(
      new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x38bdf8 : 0xa78bfa,
        transparent: true,
        opacity: 0.72,
      })
    );
    const arcMesh = new THREE.Mesh(tubeGeo, tubeMat);
    globeArcs.push(arcMesh);
    globeGroup.add(arcMesh);
  }
  rootGroup.add(globeGroup);

  return {
    rootGroup,
    emblemGroup,
    shardMesh,
    shardData,
    neuralGroup,
    neuralNodesMesh,
    neuralNodeData,
    neuralLines,
    agentsGroup,
    agentNodes,
    memoryHelixMesh,
    modularGroup,
    modularBlocksMesh,
    modularBlockData,
    modularRings,
    globeGroup,
    globePointsMesh,
    globeArcs,
    starfieldMesh,
    keyLight,
    rimLight,
    violetLight,
    hemiLight,
    fog,
    dispose: () => {
      for (const item of disposables) {
        try {
          item.dispose();
        } catch {
          // ignore cleanup failure
        }
      }
      disposables.length = 0;
    },
  };
}

function updateNeuralNodes(stage: Scene3DStage, localTime: number, amp: number): void {
  for (let i = 0; i < stage.neuralNodeData.length; i += 1) {
    const d = stage.neuralNodeData[i];
    _dummy.position.set(
      d.basePos.x + Math.sin(localTime * d.orbitSpeed + d.phase) * d.orbitRadius * amp,
      d.basePos.y + Math.cos(localTime * d.orbitSpeed * 0.9 + d.phase) * d.orbitRadius * amp,
      d.basePos.z + Math.sin(localTime * d.orbitSpeed * 0.7 + d.phase) * d.orbitRadius * amp
    );
    const pulse = d.scale * (0.85 + Math.sin(localTime * 2.8 + d.phase) * 0.24);
    _dummy.scale.setScalar(pulse);
    _dummy.rotation.set(localTime * 0.4, localTime * 0.3, 0);
    _dummy.updateMatrix();
    stage.neuralNodesMesh.setMatrixAt(i, _dummy.matrix);
  }
  stage.neuralNodesMesh.instanceMatrix.needsUpdate = true;
}

export function updateScene3DChoreography(
  stage: Scene3DStage,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  timeSec: number,
  sceneSpec: VideoSceneSpec,
  progress: number,
  localTime: number,
  energy: number
): void {
  const mode = sceneSpec.visualMode;
  const isCommercial2D =
    mode === 'product-showcase' ||
    mode === 'promo-offer' ||
    mode === 'educational-explainer' ||
    mode === 'testimonial-quote' ||
    mode === 'media-backdrop';

  const isFinale = mode === 'global-finale';
  _colorA.set(isFinale ? '#07132c' : mode === 'modular-future' ? '#060c20' : '#030712');
  if (isFinale) {
    _colorB.set('#0c214a');
    _colorA.lerp(_colorB, easeInOutCubic(progress) * 0.72);
  }
  (scene.background as THREE.Color).copy(_colorA);
  stage.fog.color.copy(_colorA);

  stage.rimLight.color.set(sceneSpec.accentHex);
  stage.violetLight.color.set(sceneSpec.secondaryHex);
  stage.rimLight.intensity = 16 + energy * 10 + (isFinale ? progress * 10 : 0);
  stage.keyLight.intensity = isFinale ? 2.1 + progress * 1.4 : 2.1;

  stage.starfieldMesh.rotation.y = timeSec * 0.025;
  stage.starfieldMesh.rotation.x = Math.sin(timeSec * 0.08) * 0.06;

  // কমার্শিয়াল বা মিডিয়া টেমপ্লেটের পিছনে মৃদু থ্রিডি স্টারফিল্ড ও নিউরাল অ্যাম্বিয়েন্ট পার্টিকেল রাখা হয় যাতে প্রিমিয়াম ডেপথ থাকে
  stage.shardMesh.visible = mode === 'fragmented-convergence';
  stage.neuralGroup.visible =
    mode === 'neural-genesis' || mode === 'ecosystem-benefits' || isCommercial2D;
  stage.agentsGroup.visible = mode === 'ecosystem-benefits';
  stage.modularGroup.visible = mode === 'modular-future';
  stage.globeGroup.visible = mode === 'global-finale';
  stage.emblemGroup.visible =
    mode === 'neural-genesis' ||
    mode === 'global-finale' ||
    (mode === 'fragmented-convergence' && progress > 0.45);

  if (isCommercial2D) {
    camera.position.set(Math.sin(localTime * 0.25) * 1.4, Math.cos(localTime * 0.2) * 0.5, 11.8);
    camera.lookAt(0, 0, 0);
    stage.neuralGroup.scale.setScalar(1.35);
    stage.neuralGroup.rotation.y = localTime * 0.12;
    updateNeuralNodes(stage, localTime, 0.45);
    return;
  }

  if (mode === 'fragmented-convergence') {
    const converge = easeInOutCubic((progress - 0.45) / 0.55);
    camera.position.set(
      Math.sin(localTime * 0.5) * (0.9 * (1 - converge)),
      Math.cos(localTime * 0.4) * 0.45,
      12.4 - converge * 2.4
    );
    camera.lookAt(0, 0, 0);

    for (let i = 0; i < stage.shardData.length; i += 1) {
      const d = stage.shardData[i];
      _vec3A.copy(d.startPos);
      _vec3A.x += Math.sin(localTime * 1.4 + d.phase) * 0.32 * (1 - converge);
      _vec3A.y += Math.cos(localTime * 1.1 + d.phase) * 0.28 * (1 - converge);
      _vec3B.copy(d.targetPos).applyAxisAngle(THREE.Object3D.DEFAULT_UP, localTime * 0.4);
      _dummy.position.lerpVectors(_vec3A, _vec3B, converge);
      _dummy.rotation.set(
        localTime * d.rotSpeed.x * (1 - converge * 0.7),
        localTime * d.rotSpeed.y,
        localTime * d.rotSpeed.z * (1 - converge * 0.8)
      );
      _dummy.scale.setScalar(d.scale * (1 - converge * 0.35));
      _dummy.updateMatrix();
      stage.shardMesh.setMatrixAt(i, _dummy.matrix);
    }
    stage.shardMesh.instanceMatrix.needsUpdate = true;

    if (stage.emblemGroup.visible) {
      const emScale = easeOutCubic((progress - 0.45) / 0.55) * 0.82;
      stage.emblemGroup.scale.setScalar(Math.max(0.01, emScale));
      stage.emblemGroup.position.set(0, 0, 0);
      stage.emblemGroup.rotation.set(0, localTime * 0.7, 0);
    }
  } else if (mode === 'neural-genesis') {
    const expand = easeOutCubic(Math.min(1, progress * 1.3));
    camera.position.set(
      Math.sin(localTime * 0.35) * 1.3,
      Math.sin(localTime * 0.25) * 0.4,
      10.8 - progress * 1.6
    );
    camera.lookAt(0, 0, 0);

    stage.emblemGroup.position.set(0, 0.2, 0);
    stage.emblemGroup.scale.setScalar(0.86 + Math.sin(localTime * 2.2) * 0.03 + energy * 0.05);
    stage.emblemGroup.rotation.set(Math.sin(localTime * 0.6) * 0.14, localTime * 0.55, 0);

    stage.neuralGroup.scale.setScalar(0.35 + expand * 0.95);
    stage.neuralGroup.rotation.y = localTime * 0.22;
    stage.neuralGroup.rotation.x = Math.sin(localTime * 0.3) * 0.12;
    updateNeuralNodes(stage, localTime, 1.0);
  } else if (mode === 'ecosystem-benefits') {
    const beatIndex = Math.floor(progress * 5);
    const orbitAngle = localTime * 0.32;
    camera.position.set(Math.sin(orbitAngle) * 2.4, Math.cos(orbitAngle * 0.7) * 0.8, 10.2);
    camera.lookAt(0, 0, 0);

    stage.neuralGroup.scale.setScalar(1.18);
    stage.neuralGroup.rotation.y = -localTime * 0.16;
    updateNeuralNodes(stage, localTime, 0.65);

    for (let i = 0; i < stage.agentNodes.length; i += 1) {
      const ag = stage.agentNodes[i];
      const a = (i / 5) * Math.PI * 2 + localTime * 0.55;
      const r = 2.45;
      const isFeatured = i === beatIndex % 5;
      ag.position.set(
        Math.cos(a) * r,
        Math.sin(a * 1.5 + i) * 1.15,
        Math.sin(a) * r * 0.75 + (isFeatured ? 0.8 : 0)
      );
      ag.rotation.y = localTime * 1.1 + i;
      ag.rotation.z = Math.sin(localTime + i) * 0.25;
      ag.scale.setScalar(isFeatured ? 1.24 + Math.sin(localTime * 4) * 0.06 : 0.88);
    }

    const helixCount = stage.memoryHelixMesh.count;
    for (let i = 0; i < helixCount; i += 1) {
      const t = i / helixCount;
      const strand = i % 2 === 0 ? 0 : Math.PI;
      const a = t * Math.PI * 6 + localTime * 1.2 + strand;
      const y = (t - 0.5) * 4.6;
      _dummy.position.set(Math.cos(a) * 0.82, y, Math.sin(a) * 0.82);
      _dummy.rotation.set(0, -a, 0);
      _dummy.scale.setScalar(0.85 + Math.sin(localTime * 3 + i * 0.4) * 0.2);
      _dummy.updateMatrix();
      stage.memoryHelixMesh.setMatrixAt(i, _dummy.matrix);
    }
    stage.memoryHelixMesh.instanceMatrix.needsUpdate = true;
  } else if (mode === 'modular-future') {
    const reveal = easeInOutCubic(Math.min(1, progress * 1.15));
    camera.position.set(
      Math.sin(localTime * 0.28) * 2.2,
      -0.4 + progress * 0.9,
      11.2 - progress * 1.4
    );
    camera.lookAt(0, 0, 0);

    stage.modularGroup.rotation.y = Math.sin(localTime * 0.35) * 0.42;
    stage.modularGroup.rotation.x = Math.cos(localTime * 0.25) * 0.14;

    for (let i = 0; i < stage.modularBlockData.length; i += 1) {
      const b = stage.modularBlockData[i];
      const wave = Math.sin(localTime * 1.8 - b.ringDist * 1.1 + b.phase);
      const pop = easeOutCubic(reveal * 4.5 - b.ringDist * 0.85);
      const expansion = 1 + progress * 0.26;
      _dummy.position.set(b.gridX * expansion, b.gridY * expansion, wave * 0.52 - 1.2 + pop * 0.8);
      _dummy.rotation.set(0, 0, Math.sin(localTime * 0.6 + b.phase) * 0.08);
      _dummy.scale.setScalar(Math.max(0.01, pop * (0.78 + wave * 0.12)));
      _dummy.updateMatrix();
      stage.modularBlocksMesh.setMatrixAt(i, _dummy.matrix);
    }
    stage.modularBlocksMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < stage.modularRings.length; i += 1) {
      const ring = stage.modularRings[i];
      ring.rotation.x = localTime * (0.35 + i * 0.15) * (i % 2 === 0 ? 1 : -1);
      ring.rotation.y = localTime * (0.28 + i * 0.12);
      ring.scale.setScalar(0.75 + progress * 0.32);
    }
  } else if (mode === 'global-finale') {
    const glide = easeInOutCubic(progress);
    camera.position.set(
      Math.sin(localTime * 0.22) * (1.2 * (1 - glide * 0.7)),
      0.5 - glide * 0.35,
      11.6 - glide * 3.1
    );
    camera.lookAt(0, 0.2, 0);

    stage.globeGroup.position.set(0, -1.6 + glide * 0.45, -1.8);
    stage.globeGroup.rotation.y = localTime * 0.28;
    stage.globeGroup.rotation.x = 0.22;
    stage.globeGroup.scale.setScalar(0.95 + glide * 0.22);

    for (let i = 0; i < stage.globeArcs.length; i += 1) {
      stage.globeArcs[i].rotation.y = Math.sin(localTime * 0.5 + i) * 0.08;
    }

    stage.emblemGroup.position.set(0, 1.35 - glide * 0.35, 1.65);
    stage.emblemGroup.scale.setScalar(0.68 + glide * 0.26 + energy * 0.04);
    stage.emblemGroup.rotation.set(0.08, localTime * 0.48, 0);
  }
}
