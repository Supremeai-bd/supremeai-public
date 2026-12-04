import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  getActiveSceneAtTime,
  type VideoProjectSpec,
  type VideoSceneSpec,
} from './videoScriptSchema';

// বাংলা মন্তব্য: SupremeAI-এর জন্য Three.js ৩ডি সিন ও ২ডি ব্রডকাস্ট কম্পোজিটর ইঞ্জিন — ৯:১৬ ভার্টিকাল ও ১৬:৯ ভিডিও লাইভ প্রিভিউ ও রিয়েল-টাইম এক্সপোর্ট।

export type SubtitleMode = 'bengali' | 'bilingual' | 'off';

export interface RenderFrameOptions {
  subtitleMode: SubtitleMode;
  showSafeGuides?: boolean;
  audioEnergy?: number;
}

const _dummy = new THREE.Object3D();
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _colorA = new THREE.Color();
const _colorB = new THREE.Color();
const _colorC = new THREE.Color();

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function detectSoftwareWebGL(): boolean {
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

interface ShardDatum {
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  scale: number;
  phase: number;
}

interface NodeDatum {
  basePos: THREE.Vector3;
  orbitRadius: number;
  orbitSpeed: number;
  phase: number;
  scale: number;
}

interface ModularBlockDatum {
  gridX: number;
  gridY: number;
  ringDist: number;
  phase: number;
}

export class SupremeVideoEngine {
  private outputCanvas: HTMLCanvasElement;
  private ctx2d: CanvasRenderingContext2D;
  private glCanvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private width: number;
  private height: number;
  public readonly isSoftwareGl: boolean;
  private contextLost = false;

  // Scene groups
  private rootGroup: THREE.Group;
  private emblemGroup: THREE.Group;
  private shardMesh: THREE.InstancedMesh;
  private shardData: ShardDatum[] = [];
  private neuralGroup: THREE.Group;
  private neuralNodesMesh: THREE.InstancedMesh;
  private neuralNodeData: NodeDatum[] = [];
  private neuralLines: THREE.LineSegments;
  private agentsGroup: THREE.Group;
  private agentNodes: THREE.Group[] = [];
  private memoryHelixMesh: THREE.InstancedMesh;
  private modularGroup: THREE.Group;
  private modularBlocksMesh: THREE.InstancedMesh;
  private modularBlockData: ModularBlockDatum[] = [];
  private modularRings: THREE.Mesh[] = [];
  private globeGroup: THREE.Group;
  private globePointsMesh: THREE.InstancedMesh;
  private globeArcs: THREE.Mesh[] = [];
  private starfieldMesh: THREE.InstancedMesh;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.PointLight;
  private violetLight: THREE.PointLight;
  private hemiLight: THREE.HemisphereLight;
  private fog: THREE.FogExp2;
  private envTexture: THREE.Texture | null = null;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(outputCanvas: HTMLCanvasElement, width: number, height: number) {
    this.outputCanvas = outputCanvas;
    this.width = width;
    this.height = height;
    this.outputCanvas.width = width;
    this.outputCanvas.height = height;

    const ctx = outputCanvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Could not initialize 2D compositor context.');
    }
    this.ctx2d = ctx;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.glCanvas = document.createElement('canvas');
    this.glCanvas.width = width;
    this.glCanvas.height = height;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#030712');
    this.fog = new THREE.FogExp2('#030712', 0.048);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 140);
    this.camera.position.set(0, 0.2, 11.5);

    try {
      const renderer = new THREE.WebGLRenderer({
        canvas: this.glCanvas,
        antialias: !this.isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.18;
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      this.renderer = renderer;

      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      this.envTexture = pmrem.fromScene(roomEnv, 0.04).texture;
      this.scene.environment = this.envTexture;
      roomEnv.dispose();
      pmrem.dispose();

      this.glCanvas.addEventListener('webglcontextlost', this.handleContextLost, false);
      this.glCanvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    } catch {
      this.renderer = null;
    }

    // 3-Point + Atmospheric Lighting Rig
    this.hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x090d1f, 0.75);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xe0f2fe, 2.2);
    this.keyLight.position.set(6, 9, 10);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.PointLight(0x38bdf8, 18, 36, 1.8);
    this.rimLight.position.set(-5.5, 3.2, 4.5);
    this.scene.add(this.rimLight);

    this.violetLight = new THREE.PointLight(0x8b5cf6, 14, 34, 1.8);
    this.violetLight.position.set(5.5, -3.5, 3.5);
    this.scene.add(this.violetLight);

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    this.starfieldMesh = this.buildStarfield();
    this.rootGroup.add(this.starfieldMesh);

    this.emblemGroup = this.buildSupremeEmblem();
    this.rootGroup.add(this.emblemGroup);

    this.shardMesh = this.buildFragmentedShards();
    this.rootGroup.add(this.shardMesh);

    const neural = this.buildNeuralConstellation();
    this.neuralGroup = neural.group;
    this.neuralNodesMesh = neural.nodes;
    this.neuralLines = neural.lines;
    this.rootGroup.add(this.neuralGroup);

    const agents = this.buildCollaborativeAgents();
    this.agentsGroup = agents.group;
    this.agentNodes = agents.agents;
    this.memoryHelixMesh = agents.helix;
    this.rootGroup.add(this.agentsGroup);

    const modular = this.buildModularArchitecture();
    this.modularGroup = modular.group;
    this.modularBlocksMesh = modular.blocks;
    this.modularRings = modular.rings;
    this.rootGroup.add(this.modularGroup);

    const globe = this.buildPlanetaryGlobe();
    this.globeGroup = globe.group;
    this.globePointsMesh = globe.points;
    this.globeArcs = globe.arcs;
    this.rootGroup.add(this.globeGroup);

    if (this.renderer && !this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
  };

  private handleContextRestored = () => {
    this.contextLost = false;
  };

  private track<T extends { dispose: () => void }>(resource: T): T {
    this.disposables.push(resource);
    return resource;
  }

  private buildStarfield(): THREE.InstancedMesh {
    const count = 160;
    const geo = this.track(new THREE.OctahedronGeometry(0.035, 0));
    const mat = this.track(
      new THREE.MeshBasicMaterial({
        color: 0xbfe9ff,
        transparent: true,
        opacity: 0.72,
      })
    );
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    for (let i = 0; i < count; i += 1) {
      const r = 8 + seededRandom(i * 3.1) * 26;
      const theta = seededRandom(i * 7.7) * Math.PI * 2;
      const phi = Math.acos(2 * seededRandom(i * 11.3) - 1);
      _dummy.position.set(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.cos(phi),
        -4 - seededRandom(i * 13.7) * 24
      );
      const s = 0.5 + seededRandom(i * 17.9) * 1.4;
      _dummy.scale.setScalar(s);
      _dummy.rotation.set(0, 0, 0);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    return mesh;
  }

  /**
   * বাংলা মন্তব্য: public/favicon.svg-এর ডাবল-হেক্সাগন ও সেন্টার কোরের সাথে সামঞ্জস্যপূর্ণ ৭-পার্টের ৩ডি SupremeAI ব্র্যান্ড এমব্লেম।
   */
  private buildSupremeEmblem(): THREE.Group {
    const group = new THREE.Group();

    const outerHexShape = createHollowHexShape(1.55, 1.24);
    const outerGeo = this.track(
      new THREE.ExtrudeGeometry(outerHexShape, {
        depth: 0.24,
        bevelEnabled: true,
        bevelThickness: 0.05,
        bevelSize: 0.04,
        bevelSegments: 3,
      })
    );
    outerGeo.center();
    const outerMat = this.track(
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
    group.add(new THREE.Mesh(outerGeo, outerMat));

    const innerHexShape = createHollowHexShape(0.98, 0.78);
    const innerGeo = this.track(
      new THREE.ExtrudeGeometry(innerHexShape, {
        depth: 0.18,
        bevelEnabled: true,
        bevelThickness: 0.035,
        bevelSize: 0.03,
        bevelSegments: 2,
      })
    );
    innerGeo.center();
    const innerMat = this.track(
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
    group.add(new THREE.Mesh(innerGeo, innerMat));

    const glassPlateShape = createHexShape(0.76);
    const glassPlateGeo = this.track(
      new THREE.ExtrudeGeometry(glassPlateShape, {
        depth: 0.06,
        bevelEnabled: false,
      })
    );
    glassPlateGeo.center();
    const glassMat = this.track(
      new THREE.MeshPhysicalMaterial({
        color: 0x1d4ed8,
        metalness: 0.1,
        roughness: 0.08,
        transmission: this.isSoftwareGl ? 0 : 0.72,
        ior: 1.55,
        thickness: 0.8,
        transparent: true,
        opacity: this.isSoftwareGl ? 0.34 : 0.82,
        depthWrite: false,
      })
    );
    group.add(new THREE.Mesh(glassPlateGeo, glassMat));

    const coreGeo = this.track(new THREE.OctahedronGeometry(0.32, 1));
    const coreMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xe0f2fe,
        emissive: 0x38bdf8,
        emissiveIntensity: 2.2,
        roughness: 0.12,
        metalness: 0.4,
      })
    );
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.name = 'emblem-core';
    group.add(coreMesh);

    const haloGeo = this.track(new THREE.TorusGeometry(1.92, 0.018, 12, 72));
    const haloMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x38bdf8,
        emissiveIntensity: 1.2,
        roughness: 0.2,
        metalness: 0.85,
      })
    );
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.name = 'emblem-halo';
    group.add(haloMesh);

    const pinGeo = this.track(new THREE.CylinderGeometry(0.04, 0.04, 0.36, 8));
    const pinMat = this.track(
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
      group.add(pin);
    }

    return group;
  }

  private buildFragmentedShards(): THREE.InstancedMesh {
    const count = 42;
    const hex = createHexShape(0.42);
    const geo = this.track(
      new THREE.ExtrudeGeometry(hex, {
        depth: 0.05,
        bevelEnabled: true,
        bevelThickness: 0.015,
        bevelSize: 0.015,
        bevelSegments: 2,
      })
    );
    geo.center();
    const mat = this.track(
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
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;

    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 + seededRandom(i * 4.2) * 0.6;
      const spreadR = 2.6 + seededRandom(i * 5.7) * 4.4;
      const startPos = new THREE.Vector3(
        Math.cos(angle) * spreadR,
        (seededRandom(i * 8.3) - 0.5) * 8.2,
        (seededRandom(i * 9.9) - 0.5) * 5.0
      );
      const ringAngle = (i / count) * Math.PI * 2;
      const targetR = 1.65 + (i % 3) * 0.42;
      const targetPos = new THREE.Vector3(
        Math.cos(ringAngle) * targetR,
        Math.sin(ringAngle) * targetR,
        ((i % 5) - 2) * 0.18
      );
      this.shardData.push({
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
      mesh.setColorAt(i, _colorA);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  }

  private buildNeuralConstellation(): {
    group: THREE.Group;
    nodes: THREE.InstancedMesh;
    lines: THREE.LineSegments;
  } {
    const group = new THREE.Group();
    const count = 96;
    const nodeGeo = this.track(new THREE.IcosahedronGeometry(0.085, 1));
    const nodeMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xbae6fd,
        emissive: 0x38bdf8,
        emissiveIntensity: 1.6,
        roughness: 0.2,
        metalness: 0.5,
      })
    );
    const nodes = new THREE.InstancedMesh(nodeGeo, nodeMat, count);
    nodes.frustumCulled = false;

    for (let i = 0; i < count; i += 1) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / count);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const radius = 2.0 + seededRandom(i * 6.1) * 2.4;
      const basePos = new THREE.Vector3(
        radius * Math.sin(phi) * Math.cos(theta),
        radius * Math.cos(phi) * 1.25,
        radius * Math.sin(phi) * Math.sin(theta)
      );
      this.neuralNodeData.push({
        basePos,
        orbitRadius: 0.14 + seededRandom(i * 9.3) * 0.28,
        orbitSpeed: 0.5 + seededRandom(i * 11.7) * 1.1,
        phase: seededRandom(i * 15.1) * Math.PI * 2,
        scale: 0.65 + seededRandom(i * 19.3) * 0.9,
      });
      _colorB.setHex(i % 4 === 0 ? 0xa78bfa : 0x38bdf8);
      nodes.setColorAt(i, _colorB);
    }
    if (nodes.instanceColor) nodes.instanceColor.needsUpdate = true;
    group.add(nodes);

    const linePositions: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const a = this.neuralNodeData[i].basePos;
      let connections = 0;
      for (let j = i + 1; j < count && connections < 3; j += 1) {
        const b = this.neuralNodeData[j].basePos;
        if (a.distanceTo(b) < 2.15) {
          linePositions.push(a.x, a.y, a.z, b.x, b.y, b.z);
          connections += 1;
        }
      }
    }
    const lineGeo = this.track(new THREE.BufferGeometry());
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
    const lineMat = this.track(
      new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.36,
      })
    );
    const lines = new THREE.LineSegments(lineGeo, lineMat);
    group.add(lines);

    return { group, nodes, lines };
  }

  private buildCollaborativeAgents(): {
    group: THREE.Group;
    agents: THREE.Group[];
    helix: THREE.InstancedMesh;
  } {
    const group = new THREE.Group();
    const agents: THREE.Group[] = [];
    const agentColors = [0x38bdf8, 0x22d3ee, 0x60a5fa, 0x818cf8, 0xa78bfa];

    const bodyGeo = this.track(new THREE.OctahedronGeometry(0.38, 1));
    const ringGeo = this.track(new THREE.TorusGeometry(0.56, 0.028, 10, 42));
    const crownGeo = this.track(new THREE.CylinderGeometry(0.08, 0.14, 0.24, 6));

    for (let i = 0; i < 5; i += 1) {
      const ag = new THREE.Group();
      const accent = agentColors[i];

      const bodyMat = this.track(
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

      const ringMat = this.track(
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

      agents.push(ag);
      group.add(ag);
    }

    const helixCount = 60;
    const helixGeo = this.track(new THREE.BoxGeometry(0.16, 0.05, 0.16));
    const helixMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x0284c7,
        emissiveIntensity: 1.1,
        metalness: 0.6,
        roughness: 0.22,
      })
    );
    const helix = new THREE.InstancedMesh(helixGeo, helixMat, helixCount);
    helix.frustumCulled = false;
    group.add(helix);

    return { group, agents, helix };
  }

  private buildModularArchitecture(): {
    group: THREE.Group;
    blocks: THREE.InstancedMesh;
    rings: THREE.Mesh[];
  } {
    const group = new THREE.Group();
    const hexShape = createHexShape(0.36);
    const blockGeo = this.track(
      new THREE.ExtrudeGeometry(hexShape, {
        depth: 0.22,
        bevelEnabled: true,
        bevelThickness: 0.03,
        bevelSize: 0.025,
        bevelSegments: 2,
      })
    );
    blockGeo.center();

    const blockMat = this.track(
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
    const count = cols * rows;
    const blocks = new THREE.InstancedMesh(blockGeo, blockMat, count);
    blocks.frustumCulled = false;

    let idx = 0;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const gx = (c - (cols - 1) / 2) * 0.82 + (r % 2 === 0 ? 0 : 0.41);
        const gy = (r - (rows - 1) / 2) * 0.72;
        const ringDist = Math.hypot(gx, gy);
        this.modularBlockData.push({
          gridX: gx,
          gridY: gy,
          ringDist,
          phase: seededRandom(idx * 5.3) * Math.PI * 2,
        });
        _colorC.setHex(idx % 3 === 0 ? 0x60a5fa : idx % 3 === 1 ? 0x818cf8 : 0x38bdf8);
        blocks.setColorAt(idx, _colorC);
        idx += 1;
      }
    }
    if (blocks.instanceColor) blocks.instanceColor.needsUpdate = true;
    group.add(blocks);

    const rings: THREE.Mesh[] = [];
    const ringRadii = [1.85, 2.55, 3.25];
    for (let i = 0; i < ringRadii.length; i += 1) {
      const rGeo = this.track(new THREE.TorusGeometry(ringRadii[i], 0.022, 12, 84));
      const rMat = this.track(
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
      rings.push(ring);
      group.add(ring);
    }

    return { group, blocks, rings };
  }

  private buildPlanetaryGlobe(): {
    group: THREE.Group;
    points: THREE.InstancedMesh;
    arcs: THREE.Mesh[];
  } {
    const group = new THREE.Group();
    const radius = 2.65;

    const sphereGeo = this.track(new THREE.SphereGeometry(radius, 36, 28));
    const sphereMat = this.track(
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
    group.add(new THREE.Mesh(sphereGeo, sphereMat));

    const wireGeo = this.track(new THREE.IcosahedronGeometry(radius + 0.03, 3));
    const wireMat = this.track(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        wireframe: true,
        transparent: true,
        opacity: 0.22,
      })
    );
    group.add(new THREE.Mesh(wireGeo, wireMat));

    const haloGeo = this.track(new THREE.TorusGeometry(radius + 0.35, 0.024, 12, 96));
    const haloMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x38bdf8,
        emissiveIntensity: 1.7,
        roughness: 0.2,
        metalness: 0.6,
      })
    );
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.rotation.x = Math.PI / 2.8;
    group.add(halo);

    const pointCount = 150;
    const pGeo = this.track(new THREE.SphereGeometry(0.045, 6, 6));
    const pMat = this.track(
      new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
      })
    );
    const points = new THREE.InstancedMesh(pGeo, pMat, pointCount);
    points.frustumCulled = false;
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
      points.setMatrixAt(i, _dummy.matrix);
    }
    points.instanceMatrix.needsUpdate = true;
    group.add(points);

    const arcs: THREE.Mesh[] = [];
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
      const tubeGeo = this.track(new THREE.TubeGeometry(curve, 32, 0.016, 6, false));
      const tubeMat = this.track(
        new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? 0x38bdf8 : 0xa78bfa,
          transparent: true,
          opacity: 0.72,
        })
      );
      const arcMesh = new THREE.Mesh(tubeGeo, tubeMat);
      arcs.push(arcMesh);
      group.add(arcMesh);
    }

    return { group, points, arcs };
  }

  public resize(width: number, height: number): void {
    if (this.width === width && this.height === height) return;
    this.width = width;
    this.height = height;
    this.outputCanvas.width = width;
    this.outputCanvas.height = height;
    this.glCanvas.width = width;
    this.glCanvas.height = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.renderer) {
      this.renderer.setSize(width, height, false);
    }
  }

  public renderFrame(timeSec: number, spec: VideoProjectSpec, options: RenderFrameOptions): void {
    const active = getActiveSceneAtTime(spec, timeSec);
    const { scene: sceneSpec, progress, localTime } = active;
    const energy = options.audioEnergy ?? 0.25;

    this.update3DScene(timeSec, sceneSpec, progress, localTime, energy);

    if (this.renderer && !this.contextLost) {
      this.renderer.render(this.scene, this.camera);
      this.ctx2d.drawImage(this.glCanvas, 0, 0, this.width, this.height);
    } else {
      this.drawFallbackBackdrop(sceneSpec, progress);
    }

    this.drawBroadcastOverlay(timeSec, spec, sceneSpec, progress, localTime, options);
  }

  private update3DScene(
    timeSec: number,
    sceneSpec: VideoSceneSpec,
    progress: number,
    localTime: number,
    energy: number
  ): void {
    const mode = sceneSpec.visualMode;

    // Background & atmospheric tint transition (midnight → inspiring finale dawn)
    const isFinale = mode === 'global-finale';
    _colorA.set(isFinale ? '#07132c' : mode === 'modular-future' ? '#060c20' : '#030712');
    if (isFinale) {
      _colorB.set('#0c214a');
      _colorA.lerp(_colorB, easeInOutCubic(progress) * 0.72);
    }
    (this.scene.background as THREE.Color).copy(_colorA);
    this.fog.color.copy(_colorA);

    this.rimLight.color.set(sceneSpec.accentHex);
    this.violetLight.color.set(sceneSpec.secondaryHex);
    this.rimLight.intensity = 16 + energy * 10 + (isFinale ? progress * 10 : 0);
    this.keyLight.intensity = isFinale ? 2.1 + progress * 1.4 : 2.1;

    this.starfieldMesh.rotation.y = timeSec * 0.025;
    this.starfieldMesh.rotation.x = Math.sin(timeSec * 0.08) * 0.06;

    // Reset visibilities cleanly
    this.shardMesh.visible = mode === 'fragmented-convergence';
    this.neuralGroup.visible = mode === 'neural-genesis' || mode === 'ecosystem-benefits';
    this.agentsGroup.visible = mode === 'ecosystem-benefits';
    this.modularGroup.visible = mode === 'modular-future';
    this.globeGroup.visible = mode === 'global-finale';
    this.emblemGroup.visible =
      mode === 'neural-genesis' ||
      mode === 'global-finale' ||
      (mode === 'fragmented-convergence' && progress > 0.45);

    // Smooth camera choreography per scene
    if (mode === 'fragmented-convergence') {
      const converge = easeInOutCubic((progress - 0.45) / 0.55);
      this.camera.position.set(
        Math.sin(localTime * 0.5) * (0.9 * (1 - converge)),
        Math.cos(localTime * 0.4) * 0.45,
        12.4 - converge * 2.4
      );
      this.camera.lookAt(0, 0, 0);

      for (let i = 0; i < this.shardData.length; i += 1) {
        const d = this.shardData[i];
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
        this.shardMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.shardMesh.instanceMatrix.needsUpdate = true;

      if (this.emblemGroup.visible) {
        const emScale = easeOutCubic((progress - 0.45) / 0.55) * 0.82;
        this.emblemGroup.scale.setScalar(Math.max(0.01, emScale));
        this.emblemGroup.position.set(0, 0, 0);
        this.emblemGroup.rotation.set(0, localTime * 0.7, 0);
      }
    } else if (mode === 'neural-genesis') {
      const expand = easeOutCubic(Math.min(1, progress * 1.3));
      this.camera.position.set(
        Math.sin(localTime * 0.35) * 1.3,
        Math.sin(localTime * 0.25) * 0.4,
        10.8 - progress * 1.6
      );
      this.camera.lookAt(0, 0, 0);

      this.emblemGroup.position.set(0, 0.2, 0);
      this.emblemGroup.scale.setScalar(0.86 + Math.sin(localTime * 2.2) * 0.03 + energy * 0.05);
      this.emblemGroup.rotation.set(Math.sin(localTime * 0.6) * 0.14, localTime * 0.55, 0);

      this.neuralGroup.scale.setScalar(0.35 + expand * 0.95);
      this.neuralGroup.rotation.y = localTime * 0.22;
      this.neuralGroup.rotation.x = Math.sin(localTime * 0.3) * 0.12;
      this.updateNeuralNodes(localTime, 1.0);
    } else if (mode === 'ecosystem-benefits') {
      const beatIndex = Math.floor(progress * 5);
      const orbitAngle = localTime * 0.32;
      this.camera.position.set(Math.sin(orbitAngle) * 2.4, Math.cos(orbitAngle * 0.7) * 0.8, 10.2);
      this.camera.lookAt(0, 0, 0);

      this.neuralGroup.scale.setScalar(1.18);
      this.neuralGroup.rotation.y = -localTime * 0.16;
      this.updateNeuralNodes(localTime, 0.65);

      for (let i = 0; i < this.agentNodes.length; i += 1) {
        const ag = this.agentNodes[i];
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
        const sc = isFeatured ? 1.24 + Math.sin(localTime * 4) * 0.06 : 0.88;
        ag.scale.setScalar(sc);
      }

      const helixCount = this.memoryHelixMesh.count;
      for (let i = 0; i < helixCount; i += 1) {
        const t = i / helixCount;
        const strand = i % 2 === 0 ? 0 : Math.PI;
        const a = t * Math.PI * 6 + localTime * 1.2 + strand;
        const y = (t - 0.5) * 4.6;
        _dummy.position.set(Math.cos(a) * 0.82, y, Math.sin(a) * 0.82);
        _dummy.rotation.set(0, -a, 0);
        _dummy.scale.setScalar(0.85 + Math.sin(localTime * 3 + i * 0.4) * 0.2);
        _dummy.updateMatrix();
        this.memoryHelixMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.memoryHelixMesh.instanceMatrix.needsUpdate = true;
    } else if (mode === 'modular-future') {
      const reveal = easeInOutCubic(Math.min(1, progress * 1.15));
      this.camera.position.set(
        Math.sin(localTime * 0.28) * 2.2,
        -0.4 + progress * 0.9,
        11.2 - progress * 1.4
      );
      this.camera.lookAt(0, 0, 0);

      this.modularGroup.rotation.y = Math.sin(localTime * 0.35) * 0.42;
      this.modularGroup.rotation.x = Math.cos(localTime * 0.25) * 0.14;

      for (let i = 0; i < this.modularBlockData.length; i += 1) {
        const b = this.modularBlockData[i];
        const wave = Math.sin(localTime * 1.8 - b.ringDist * 1.1 + b.phase);
        const pop = easeOutCubic(reveal * 4.5 - b.ringDist * 0.85);
        const expansion = 1 + progress * 0.26;
        _dummy.position.set(
          b.gridX * expansion,
          b.gridY * expansion,
          wave * 0.52 - 1.2 + pop * 0.8
        );
        _dummy.rotation.set(0, 0, Math.sin(localTime * 0.6 + b.phase) * 0.08);
        _dummy.scale.setScalar(Math.max(0.01, pop * (0.78 + wave * 0.12)));
        _dummy.updateMatrix();
        this.modularBlocksMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.modularBlocksMesh.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < this.modularRings.length; i += 1) {
        const ring = this.modularRings[i];
        ring.rotation.x = localTime * (0.35 + i * 0.15) * (i % 2 === 0 ? 1 : -1);
        ring.rotation.y = localTime * (0.28 + i * 0.12);
        ring.scale.setScalar(0.75 + progress * 0.32);
      }
    } else if (mode === 'global-finale') {
      const glide = easeInOutCubic(progress);
      this.camera.position.set(
        Math.sin(localTime * 0.22) * (1.2 * (1 - glide * 0.7)),
        0.5 - glide * 0.35,
        11.6 - glide * 3.1
      );
      this.camera.lookAt(0, 0.2, 0);

      this.globeGroup.position.set(0, -1.6 + glide * 0.45, -1.8);
      this.globeGroup.rotation.y = localTime * 0.28;
      this.globeGroup.rotation.x = 0.22;
      this.globeGroup.scale.setScalar(0.95 + glide * 0.22);

      for (let i = 0; i < this.globeArcs.length; i += 1) {
        this.globeArcs[i].rotation.y = Math.sin(localTime * 0.5 + i) * 0.08;
      }

      this.emblemGroup.position.set(0, 1.35 - glide * 0.35, 1.65);
      this.emblemGroup.scale.setScalar(0.68 + glide * 0.26 + energy * 0.04);
      this.emblemGroup.rotation.set(0.08, localTime * 0.48, 0);
    }
  }

  private updateNeuralNodes(localTime: number, amp: number): void {
    for (let i = 0; i < this.neuralNodeData.length; i += 1) {
      const d = this.neuralNodeData[i];
      _dummy.position.set(
        d.basePos.x + Math.sin(localTime * d.orbitSpeed + d.phase) * d.orbitRadius * amp,
        d.basePos.y + Math.cos(localTime * d.orbitSpeed * 0.9 + d.phase) * d.orbitRadius * amp,
        d.basePos.z + Math.sin(localTime * d.orbitSpeed * 0.7 + d.phase) * d.orbitRadius * amp
      );
      const pulse = d.scale * (0.85 + Math.sin(localTime * 2.8 + d.phase) * 0.24);
      _dummy.scale.setScalar(pulse);
      _dummy.rotation.set(localTime * 0.4, localTime * 0.3, 0);
      _dummy.updateMatrix();
      this.neuralNodesMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.neuralNodesMesh.instanceMatrix.needsUpdate = true;
  }

  private drawFallbackBackdrop(sceneSpec: VideoSceneSpec, progress: number): void {
    const { ctx2d: ctx, width: w, height: h } = this;
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#020617');
    bg.addColorStop(0.5, '#0b1838');
    bg.addColorStop(1, '#030712');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const glow = ctx.createRadialGradient(w * 0.5, h * 0.44, 12, w * 0.5, h * 0.44, w * 0.65);
    glow.addColorStop(0, `${sceneSpec.accentHex}44`);
    glow.addColorStop(0.6, `${sceneSpec.secondaryHex}1a`);
    glow.addColorStop(1, 'rgba(3,7,18,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.strokeStyle = `${sceneSpec.accentHex}55`;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 4; i += 1) {
      ctx.beginPath();
      ctx.arc(
        w * 0.5,
        h * 0.44,
        (w * 0.14 + i * w * 0.08) * (0.94 + progress * 0.08),
        0,
        Math.PI * 2
      );
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawBroadcastOverlay(
    timeSec: number,
    spec: VideoProjectSpec,
    sceneSpec: VideoSceneSpec,
    progress: number,
    localTime: number,
    options: RenderFrameOptions
  ): void {
    const { ctx2d: ctx, width: w, height: h } = this;
    const isPortrait = h >= w;
    const u = Math.min(w, h);

    // Subtle top & bottom measured cinema contrast scrims
    const topScrim = ctx.createLinearGradient(0, 0, 0, h * 0.24);
    topScrim.addColorStop(0, 'rgba(2, 6, 23, 0.72)');
    topScrim.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = topScrim;
    ctx.fillRect(0, 0, w, h * 0.24);

    const bottomScrim = ctx.createLinearGradient(0, h * 0.64, 0, h);
    bottomScrim.addColorStop(0, 'rgba(2, 6, 23, 0)');
    bottomScrim.addColorStop(0.55, 'rgba(2, 6, 23, 0.72)');
    bottomScrim.addColorStop(1, 'rgba(2, 6, 23, 0.92)');
    ctx.fillStyle = bottomScrim;
    ctx.fillRect(0, h * 0.64, w, h * 0.36);

    // Scene transition smooth fade envelope (first 0.45s in, last 0.35s cross-soften)
    const duration = Math.max(1, sceneSpec.endSec - sceneSpec.startSec);
    const fadeIn = easeOutCubic(Math.min(1, localTime / 0.55));
    const fadeOut =
      sceneSpec.visualMode === 'global-finale'
        ? 1
        : easeOutCubic(Math.min(1, Math.max(0, (duration - localTime) / 0.4)));
    const sceneAlpha = Math.min(fadeIn, fadeOut);

    // Subtle top brand signature (clean unboxed text)
    ctx.save();
    ctx.globalAlpha = 0.82;
    ctx.fillStyle = '#e2e8f0';
    ctx.font = `600 ${Math.round(u * 0.024)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const topY = Math.round(h * 0.052);
    this.drawVectorEmblem(
      ctx,
      Math.round(w * 0.085),
      topY,
      Math.round(u * 0.025),
      sceneSpec.accentHex
    );
    ctx.fillText(spec.brandName, Math.round(w * 0.085 + u * 0.044), topY + 1);

    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(186, 230, 253, 0.78)';
    ctx.font = `500 ${Math.round(u * 0.021)}px "JetBrains Mono", monospace`;
    const mins = Math.floor(timeSec / 60);
    const secs = Math.floor(timeSec % 60);
    ctx.fillText(
      `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
      Math.round(w * 0.92),
      topY + 1
    );
    ctx.restore();

    // Main Kinetic Typography Block
    ctx.save();
    ctx.globalAlpha = sceneAlpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const slideOffset = (1 - fadeIn) * u * 0.035;
    const isFinale = sceneSpec.visualMode === 'global-finale';
    const hasKeywords = Array.isArray(sceneSpec.keywords) && sceneSpec.keywords.length > 0;

    if (isFinale) {
      // Scene 5 — Emotional Brand Finale & CTA
      const showCta = progress >= 0.56;
      const ctaAlpha = easeOutCubic((progress - 0.56) / 0.18);
      const centerBaseY = isPortrait ? h * 0.56 : h * 0.54;

      // Brand title
      ctx.font = `700 ${Math.round(u * 0.092)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
      ctx.shadowBlur = 24;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(spec.brandName, w * 0.5, centerBaseY + slideOffset);

      ctx.shadowBlur = 0;
      ctx.font = `600 ${Math.round(u * 0.038)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = '#bae6fd';
      ctx.fillText(spec.sloganPrimary, w * 0.5, centerBaseY + u * 0.088 + slideOffset);

      ctx.font = `500 ${Math.round(u * 0.034)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = '#e0f2fe';
      ctx.fillText(spec.sloganSecondary, w * 0.5, centerBaseY + u * 0.142 + slideOffset);

      if (showCta && (sceneSpec.ctaPrimary || sceneSpec.ctaSecondary)) {
        ctx.save();
        ctx.globalAlpha = sceneAlpha * ctaAlpha;
        const ctaY = centerBaseY + u * 0.228;
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(w * 0.32, ctaY - u * 0.042);
        ctx.lineTo(w * 0.68, ctaY - u * 0.042);
        ctx.stroke();

        ctx.font = `700 ${Math.round(u * 0.029)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = '#ffffff';
        if (sceneSpec.ctaPrimary) {
          ctx.fillText(sceneSpec.ctaPrimary, w * 0.5, ctaY);
        }
        ctx.font = `500 ${Math.round(u * 0.025)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = '#7dd3fc';
        if (sceneSpec.ctaSecondary) {
          ctx.fillText(sceneSpec.ctaSecondary, w * 0.5, ctaY + u * 0.046);
        }
        ctx.restore();
      }
    } else if (hasKeywords && sceneSpec.keywords) {
      // Scene 3 & Scene 4 — Rotating High-Impact Phrases synced to sub-beats
      const count = sceneSpec.keywords.length;
      const beatFloat = Math.min(count - 0.001, progress * count);
      const beatIdx = Math.floor(beatFloat);
      const beatLocal = beatFloat - beatIdx;
      const beatAlpha = Math.min(
        easeOutCubic(Math.min(1, beatLocal / 0.18)),
        easeOutCubic(Math.min(1, (1 - beatLocal) / 0.14))
      );
      const beatSlide = (1 - easeOutCubic(Math.min(1, beatLocal / 0.22))) * u * 0.028;
      const phrase = sceneSpec.keywords[beatIdx];
      const textY = isPortrait ? h * 0.215 : h * 0.19;

      if (sceneSpec.qualifier) {
        ctx.font = `600 ${Math.round(u * 0.021)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = 'rgba(167, 139, 250, 0.92)';
        ctx.fillText(sceneSpec.qualifier, w * 0.5, textY - u * 0.072);
      }

      ctx.save();
      ctx.globalAlpha = sceneAlpha * beatAlpha;
      ctx.font = `700 ${Math.round(u * 0.056)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = `${sceneSpec.accentHex}80`;
      ctx.shadowBlur = 18;
      this.drawWrappedText(ctx, phrase, w * 0.5, textY + beatSlide, w * 0.84, Math.round(u * 0.07));
      ctx.restore();

      // Quiet beat progress indicator dashes (no pill bubbles)
      const dashW = u * 0.055;
      const dashGap = u * 0.018;
      const totalDashW = count * dashW + (count - 1) * dashGap;
      const startX = (w - totalDashW) * 0.5;
      const dashY = textY + u * 0.105;
      for (let i = 0; i < count; i += 1) {
        ctx.fillStyle = i === beatIdx ? sceneSpec.accentHex : 'rgba(148, 163, 184, 0.35)';
        ctx.fillRect(startX + i * (dashW + dashGap), dashY, dashW, 3);
      }
    } else {
      // Scene 1 & Scene 2 — Bold Centered Cinematic Title
      const textY =
        sceneSpec.visualMode === 'neural-genesis'
          ? isPortrait
            ? h * 0.67
            : h * 0.66
          : isPortrait
            ? h * 0.23
            : h * 0.21;

      ctx.font = `700 ${Math.round(u * 0.064)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = `${sceneSpec.accentHex}70`;
      ctx.shadowBlur = 22;
      this.drawWrappedText(
        ctx,
        sceneSpec.headline,
        w * 0.5,
        textY + slideOffset,
        w * 0.84,
        Math.round(u * 0.078)
      );

      if (sceneSpec.subHeadline) {
        ctx.shadowBlur = 0;
        ctx.font = `500 ${Math.round(u * 0.027)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = '#bae6fd';
        ctx.fillText(sceneSpec.subHeadline, w * 0.5, textY + u * 0.105 + slideOffset);
      }
    }
    ctx.restore();

    // Bengali Subtitles in Lower-Third Safe Zone (Noto Sans Bengali)
    if (options.subtitleMode !== 'off' && sceneSpec.voiceoverBn.trim()) {
      this.drawSubtitles(ctx, sceneSpec, progress, sceneAlpha, options.subtitleMode, w, h, u);
    }

    // Bottom subtle timeline hairline across full video duration
    const overallProgress = Math.max(0, Math.min(1, timeSec / Math.max(1, spec.totalDurationSec)));
    ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.fillRect(0, h - 4, w, 4);
    const barGrad = ctx.createLinearGradient(0, 0, w, 0);
    barGrad.addColorStop(0, '#22d3ee');
    barGrad.addColorStop(0.55, '#3b82f6');
    barGrad.addColorStop(1, '#8b5cf6');
    ctx.fillStyle = barGrad;
    ctx.fillRect(0, h - 4, w * overallProgress, 4);
  }

  private drawSubtitles(
    ctx: CanvasRenderingContext2D,
    sceneSpec: VideoSceneSpec,
    progress: number,
    sceneAlpha: number,
    mode: SubtitleMode,
    w: number,
    h: number,
    u: number
  ): void {
    // Split long Bengali voiceover naturally into 1-2 synced subtitle chunks so subtitles stay readable & crisp
    const raw = sceneSpec.voiceoverBn.trim();
    const parts = raw
      .split(/(?<=[।?!—])\s+/)
      .map((p) => p.trim())
      .filter(Boolean);

    let activeBn = raw;
    if (parts.length > 1) {
      const chunkIdx = Math.min(parts.length - 1, Math.floor(progress * parts.length));
      activeBn = parts[chunkIdx];
    }

    const fontSize = Math.round(u * 0.033);
    const lineHeight = Math.round(fontSize * 1.48);
    ctx.save();
    ctx.globalAlpha = Math.min(1, sceneAlpha * 1.05);
    ctx.font = `500 ${fontSize}px "Noto Sans Bengali", "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const maxTextWidth = w * 0.84;
    const lines = this.wrapTextLines(ctx, activeBn, maxTextWidth);
    const blockHeight =
      lines.length * lineHeight + (mode === 'bilingual' ? u * 0.042 : 0) + u * 0.036;
    const boxW = Math.min(w * 0.9, maxTextWidth + u * 0.075);
    const boxX = (w - boxW) * 0.5;
    const boxY = h * 0.885 - blockHeight * 0.5;

    // Measured dark contrast backdrop for WCAG AA Bengali subtitle legibility
    ctx.fillStyle = 'rgba(3, 8, 22, 0.76)';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
    ctx.lineWidth = 1;
    this.roundRect(ctx, boxX, boxY, boxW, blockHeight, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    const firstLineY = boxY + u * 0.02 + lineHeight * 0.5;
    lines.forEach((line, idx) => {
      ctx.fillText(line, w * 0.5, firstLineY + idx * lineHeight);
    });

    if (mode === 'bilingual') {
      ctx.font = `500 ${Math.round(u * 0.021)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = 'rgba(186, 230, 253, 0.82)';
      ctx.fillText(sceneSpec.headline, w * 0.5, firstLineY + lines.length * lineHeight + u * 0.008);
    }

    ctx.restore();
  }

  private drawVectorEmblem(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    accentHex: string
  ): void {
    ctx.save();
    ctx.translate(cx, cy);

    const drawHex = (r: number) => {
      ctx.beginPath();
      for (let i = 0; i < 6; i += 1) {
        const a = (Math.PI / 3) * i - Math.PI / 2;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };

    ctx.strokeStyle = accentHex;
    ctx.lineWidth = Math.max(1.5, radius * 0.14);
    drawHex(radius);
    ctx.stroke();

    ctx.fillStyle = `${accentHex}33`;
    ctx.lineWidth = Math.max(1, radius * 0.09);
    drawHex(radius * 0.62);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const words = text.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  private drawWrappedText(
    ctx: CanvasRenderingContext2D,
    text: string,
    cx: number,
    cy: number,
    maxWidth: number,
    lineHeight: number
  ): void {
    const lines = this.wrapTextLines(ctx, text, maxWidth);
    const totalH = (lines.length - 1) * lineHeight;
    lines.forEach((line, idx) => {
      ctx.fillText(line, cx, cy - totalH * 0.5 + idx * lineHeight);
    });
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  public dispose(): void {
    this.glCanvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.glCanvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    for (const item of this.disposables) {
      try {
        item.dispose();
      } catch {
        // ignore disposal cleanup error
      }
    }
    this.disposables = [];
    if (this.envTexture) {
      this.envTexture.dispose();
      this.envTexture = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
  }
}
