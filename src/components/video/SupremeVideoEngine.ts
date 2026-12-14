import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getActiveSceneAtTime, type VideoProjectSpec } from './videoScriptSchema';
import {
  drawBroadcastOverlay,
  type BroadcastRenderOptions,
  type LegacyOrModernSubtitleMode,
} from './engine/broadcastOverlay2d';
import {
  drawFallbackBackdrop,
  MediaImageCache,
  renderHybridSceneLayer,
} from './engine/mediaAndTemplates2d';
import {
  createScene3DStage,
  detectSoftwareWebGL,
  type Scene3DStage,
  updateScene3DChoreography,
} from './engine/sceneBuilders3d';

// বাংলা মন্তব্য: SupremeAI হাইব্রিড ভিডিও রেন্ডারিং অর্কেস্ট্রেটর — ৩ডি WebGL সিন + কাস্টম ছবি/কমার্শিয়াল ২ডি কার্ড + কারাওকে বাংলা সাবটাইটেল।

export type SubtitleMode = LegacyOrModernSubtitleMode;
export type RenderFrameOptions = BroadcastRenderOptions;

export class SupremeVideoEngine {
  private outputCanvas: HTMLCanvasElement;
  private ctx2d: CanvasRenderingContext2D;
  private glCanvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private stage: Scene3DStage;
  private imageCache: MediaImageCache;
  private width: number;
  private height: number;
  public readonly isSoftwareGl: boolean;
  private contextLost = false;
  private envTexture: THREE.Texture | null = null;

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
    this.imageCache = new MediaImageCache();

    this.glCanvas = document.createElement('canvas');
    this.glCanvas.width = width;
    this.glCanvas.height = height;

    this.scene = new THREE.Scene();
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

    this.stage = createScene3DStage(this.scene, this.isSoftwareGl);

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

  public preloadMedia(spec: VideoProjectSpec): void {
    this.imageCache.preloadSpec(spec);
  }

  public getDimensions(): { width: number; height: number } {
    return { width: this.width, height: this.height };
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
    this.imageCache.preloadSpec(spec);
    const active = getActiveSceneAtTime(spec, timeSec);
    const { scene: sceneSpec, progress, localTime } = active;
    const energy = options.audioEnergy ?? 0.25;

    updateScene3DChoreography(
      this.stage,
      this.scene,
      this.camera,
      timeSec,
      sceneSpec,
      progress,
      localTime,
      energy
    );

    if (this.renderer && !this.contextLost) {
      this.renderer.render(this.scene, this.camera);
      this.ctx2d.drawImage(this.glCanvas, 0, 0, this.width, this.height);
    } else {
      drawFallbackBackdrop(this.ctx2d, this.width, this.height, sceneSpec, progress);
    }

    const handledCenterCard = renderHybridSceneLayer(
      this.ctx2d,
      this.width,
      this.height,
      spec,
      sceneSpec,
      progress,
      localTime,
      this.imageCache
    );

    drawBroadcastOverlay(
      this.ctx2d,
      this.width,
      this.height,
      timeSec,
      spec,
      sceneSpec,
      progress,
      localTime,
      options,
      this.imageCache,
      handledCenterCard
    );
  }

  public dispose(): void {
    this.glCanvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.glCanvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.stage.dispose();
    this.imageCache.clear();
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
