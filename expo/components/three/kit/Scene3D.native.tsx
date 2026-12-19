import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AppState,
  Image,
  PixelRatio,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Canvas, type CanvasRef, type RNCanvasContext } from "react-native-webgpu";
import * as THREE from "three/webgpu";

import type { BlobShadowOptions, Scene3DApi, Scene3DProps, Scene3DStats, Vec3 } from "./types";

import { makeBlobShadow, type BlobShadow } from "./blobShadow";
import { MAX_FRAME_DT, MAX_PIXEL_RATIO, scene3dFlags } from "./config";
import { getDevice, onDeviceLost } from "./gpu";
import { applyLook, bakeSkyEnvironment, createLook, relightLook, sunDirection, updateLook } from "./look";
import { applyStudioEnvironment, disposeRenderer, makeRenderer } from "./renderer";

export type { Look, Scene3DApi, Scene3DProps, Scene3DStats, Vec3 } from "./types";

/**
 * The one way to put three.js on screen. It owns the canvas, renderer, camera, default lights, resize and the
 * frame loop, and keeps the known react-native-webgpu failure modes out of reach:
 * shared device, capped pixel ratio, no shadow maps unless the shell allows them, paused in the background,
 * rebuilt after a device loss, and the poster instead of a crash.
 */
export function Scene3D(props: Scene3DProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <Scene3DBoundary
      key={attempt}
      poster={props.poster}
      label={props.label}
      style={props.style}
      onRetry={() => setAttempt((n) => n + 1)}
      onFail={props.onFail}
    >
      <Scene3DInner {...props} onRetry={() => setAttempt((n) => n + 1)} />
    </Scene3DBoundary>
  );
}

type BoundaryProps = {
  poster?: Scene3DProps["poster"];
  label?: string;
  style?: StyleProp<ViewStyle>;
  onRetry: () => void;
  onFail?: (error: unknown) => void;
  children: ReactNode;
};

class Scene3DBoundary extends Component<BoundaryProps, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  componentDidCatch(error: unknown) {
    this.props.onFail?.(error);
  }
  render() {
    if (this.state.error == null) return this.props.children;
    return (
      <Still
        poster={this.props.poster}
        label={this.props.label}
        style={this.props.style}
        onRetry={this.props.onRetry}
      />
    );
  }
}

function Still({
  poster,
  label,
  style,
  onRetry,
}: {
  poster?: Scene3DProps["poster"];
  label?: string;
  style?: StyleProp<ViewStyle>;
  onRetry: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Tap to reload the 3D view. ${label ?? "3D view"} paused.`}
      onPress={onRetry}
      style={[styles.fill, style]}
    >
      {poster ? (
        <Image source={poster} style={StyleSheet.absoluteFill} resizeMode="cover" />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.fallback]} />
      )}
      <View style={styles.retry}>
        <Text style={styles.retryText}>Tap to reload the 3D view</Text>
      </View>
    </Pressable>
  );
}

type InnerProps = Scene3DProps & { onRetry: () => void };

function Scene3DInner({
  setup,
  frame,
  camera: cameraProps,
  look,
  environment = "studio",
  background = "#000000",
  shadows = "blob",
  maxPixelRatio = MAX_PIXEL_RATIO,
  label,
  poster,
  onStats,
  onFail,
  onEvent,
  style,
  children,
  onRetry,
}: InnerProps) {
  const canvasRef = useRef<CanvasRef>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const live = useRef({ setup, frame, onStats, onFail, onEvent });
  live.current = { setup, frame, onStats, onFail, onEvent };
  const emit = (what: string, detail?: unknown) => live.current.onEvent?.(what, detail);
  const resize = useRef<((w: number, h: number) => void) | null>(null);

  const fail = useCallback((error: unknown) => {
    console.error("[Scene3D]", error instanceof Error ? error.message : String(error));
    live.current.onFail?.(error);
    setFailed(error ?? new Error("Scene3D failed"));
  }, []);

  useEffect(() => {
    const mountedAt = performance.now();
    const timings: Record<string, number> = {};
    const mark = (step: string) => {
      timings[step] ??= Math.round(performance.now() - mountedAt);
    };
    let disposed = false;
    let raf = 0;
    let renderer: THREE.WebGPURenderer | null = null;
    let context: RNCanvasContext | null = null;
    let envTarget: { dispose: () => void } | null = null;
    let cleanup: void | (() => void);
    let active = AppState.currentState === "active";
    let lost = false;
    let losses = 0;
    let started = false;
    let ready = false;
    let last = 0;
    let elapsed = 0;
    let frames = 0;
    let firstFrameMs: number | null = null;
    let readyMs: number | null = null;
    let recoveries = 0;
    let pausedFrames = 0;
    let backgroundTicks = 0;
    let intervals: number[] = [];
    let statsAt = 0;
    let lastStats: Scene3DStats | null = null;
    const blobs: BlobShadow[] = [];
    const shadowTargets: { target: THREE.Object3D; options: BlobShadowOptions }[] = [];
    const pixelRatio = Math.min(PixelRatio.get(), maxPixelRatio);
    let shadowMaps = scene3dFlags.shadowMaps && shadows === "map";
    let safeMode = false;
    let lastLossAt = -Infinity;

    const scene = new THREE.Scene();
    const target: Vec3 = cameraProps?.target ?? [0, 0, 0];
    const camera = new THREE.PerspectiveCamera(
      cameraProps?.fov ?? 40,
      1,
      cameraProps?.near ?? 0.1,
      cameraProps?.far ?? 200,
    );
    camera.position.set(...(cameraProps?.position ?? [0, 2, 6]));
    camera.lookAt(new THREE.Vector3(...target));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(-3, 6, 4);
    scene.add(keyLight, keyLight.target);
    const fill = new THREE.HemisphereLight(0xffffff, 0x404040, environment === "studio" ? 0.25 : 0.9);
    scene.add(fill);
    const liveLook = look ? createLook(look) : null;
    if (liveLook) applyLook(liveLook, scene, keyLight, fill, camera, target, background === "transparent");
    else if (background !== "transparent") scene.background = new THREE.Color(background);
    // The sky's light is baked into the environment; a changed look re-bakes it at most four times a second.
    let lookDirty = false;
    let bakedAt = 0;
    if (shadowMaps) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.bias = -0.0005;
    }

    const size = { width: 1, height: 1 };
    const api: Scene3DApi = {
      scene,
      camera,
      get renderer() {
        return renderer!;
      },
      keyLight,
      fill,
      setLook: (patch) => {
        if (!liveLook) return;
        if (updateLook(liveLook, patch)) lookDirty = true;
        relightLook(liveLook, keyLight, fill, target);
      },
      size,
      shadow: (target, options) => {
        shadowTargets.push({ target, options });
        if (shadowMaps) {
          target.traverse((o: THREE.Object3D) => {
            o.castShadow = true;
          });
          return;
        }
        addBlob(target, options);
      },
      markReady: () => {
        if (ready) return;
        ready = true;
        readyMs = Math.round(performance.now() - mountedAt);
      },
    };

    function addBlob(target: THREE.Object3D, options: BlobShadowOptions) {
      const parent = target.parent && target.parent !== scene ? target.parent : scene;
      const blob = makeBlobShadow(target, { local: parent !== scene, ...options });
      blobs.push(blob);
      parent.add(blob.mesh);
    }

    // Safe mode after repeated device loss: no shadow maps (blob shadows instead), pixel ratio 1.
    const enterSafeMode = () => {
      safeMode = true;
      if (shadowMaps) {
        shadowMaps = false;
        keyLight.castShadow = false;
        for (const { target, options } of shadowTargets) addBlob(target, options);
      }
    };

    const applySize = (w: number, h: number) => {
      if (w < 1 || h < 1) return;
      size.width = w;
      size.height = h;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (renderer) {
        renderer.setPixelRatio(safeMode ? 1 : pixelRatio);
        renderer.setSize(w, h, false);
      }
    };
    resize.current = applySize;

    // Resolves false, and never rejects, when the scene is gone or a later device loss has replaced this build:
    // that loss's recovery builds the renderer.
    const buildRenderer = async () => {
      const at = losses;
      const replaced = () => disposed || at !== losses;
      try {
        const device = await getDevice();
        mark("device");
        if (replaced()) return false;
        const built = makeRenderer(context!, device, shadowMaps ? "map" : "blob", background === "transparent");
        renderer = built;
        applySize(size.width, size.height);
        await built.init();
        mark("rendererInit");
        if (replaced()) return false;
        if (liveLook) bakeLook(performance.now());
        else if (environment === "studio") envTarget = applyStudioEnvironment(built, scene);
        mark("environment");
        lost = false;
        return true;
      } catch (error) {
        if (replaced()) return false;
        throw error;
      }
    };

    const bakeLook = (now: number) => {
      if (!renderer || !liveLook) return;
      const previous = envTarget;
      const baked = bakeSkyEnvironment(renderer, liveLook, sunDirection(liveLook));
      scene.environment = baked.texture;
      envTarget = baked;
      previous?.dispose();
      lookDirty = false;
      bakedAt = now;
    };

    const report = (now: number) => {
      if (now - statsAt < 1000 || intervals.length === 0) return;
      statsAt = now;
      const sorted = [...intervals].sort((a, b) => a - b);
      const sum = intervals.reduce((a, b) => a + b, 0);
      lastStats = {
        frames,
        fps: Math.round((intervals.length / sum) * 10) / 10,
        p50: Math.round(sorted[Math.floor(sorted.length * 0.5)] * 1000 * 10) / 10,
        p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] * 1000 * 10) / 10,
        max: Math.round(sorted[sorted.length - 1] * 1000 * 10) / 10,
        over20: intervals.filter((i) => i > 0.02).length,
        firstFrameMs,
        readyMs,
        recoveries,
        pausedFrames,
        backgroundTicks,
        shadowMaps,
        safeMode,
        pixelRatio,
        canvas: [Math.round(size.width * pixelRatio), Math.round(size.height * pixelRatio)],
        timings,
      };
      intervals = [];
      live.current.onStats?.(lastStats);
    };

    const tick = (now: number) => {
      if (disposed) return;
      // Inactive: stop scheduling. React Native keeps firing requestAnimationFrame while the app is in the
      // background, tens of thousands of times a second; the AppState listener restarts the loop.
      if (!active) {
        backgroundTicks += 1;
        return;
      }
      raf = requestAnimationFrame(tick);
      if (!renderer || lost) {
        pausedFrames += 1;
        return;
      }
      const raw = last === 0 ? 1 / 60 : (now - last) / 1000;
      last = now;
      if (frames > 0) intervals.push(raw);
      const dt = Math.min(raw, MAX_FRAME_DT);
      elapsed += dt;
      try {
        live.current.frame?.(api, dt, elapsed);
        if (lookDirty && now - bakedAt > 250) bakeLook(now);
        for (const blob of blobs) blob.update();
        renderer.render(scene, camera);
        context!.present();
      } catch (error) {
        end(error);
        return;
      }
      frames += 1;
      if (firstFrameMs == null) firstFrameMs = Math.round(performance.now() - mountedAt);
      if (frames === 2) mark("secondFrame");
      report(now);
    };

    const start = () => {
      // Before `setup` is done a resume or a recovery must not run `frame`; startup starts the loop itself.
      if (!started) return;
      cancelAnimationFrame(raf);
      last = 0;
      raf = requestAnimationFrame(tick);
    };

    const appState = AppState.addEventListener("change", (state) => {
      const next = state === "active";
      if (next === active) return;
      active = next;
      emit(next ? "resumed" : "paused", { frames, backgroundTicks });
      // Background: stop submitting (iOS holds every submit in memory until return). Foreground: fresh clock.
      if (next) start();
    });

    let recovering: Promise<void> | null = null;
    const recover = async () => {
      // Before the scene has its canvas, startup's own build takes the new device.
      if (disposed || !context) return;
      // A second loss soon after a recovery means this scene itself loses the device: rebuild it in safe mode.
      // A loss in safe mode gives up and shows the poster.
      const now = performance.now();
      const repeat = now - lastLossAt < 10000;
      lastLossAt = now;
      if (repeat && safeMode) {
        end(new Error("GPU device lost again in safe mode"));
        return;
      }
      emit("device-lost", { repeat });
      if (repeat) {
        enterSafeMode();
        emit("safe-mode");
      }
      lost = true;
      const loss = ++losses;
      const old = renderer;
      renderer = null;
      envTarget = null;
      if (old) disposeRenderer(old);
      // A later loss has its own recovery: this one stops retrying and leaves the scene to it.
      for (let tries = 0; tries < 2 && !disposed && loss === losses; tries++) {
        try {
          if (!(await buildRenderer())) return;
          recoveries += 1;
          start();
          emit("recovered", { recoveries });
          return;
        } catch {
          // try once more with a fresh device
        }
      }
      if (!disposed && loss === losses) end(new Error("GPU device lost and could not be recovered"));
    };
    const stopLossListener = onDeviceLost(() => {
      const run = recover().finally(() => {
        if (recovering === run) recovering = null;
      });
      recovering = run;
    });

    let tornDown = false;
    const teardown = () => {
      if (tornDown) return;
      tornDown = true;
      disposed = true;
      cancelAnimationFrame(raf);
      appState.remove();
      stopLossListener();
      try {
        cleanup?.();
      } catch {}
      for (const blob of blobs) blob.dispose();
      envTarget?.dispose();
      if (renderer) disposeRenderer(renderer);
      resize.current = null;
    };

    // A scene that has failed frees its renderer and listeners at once, not when the screen goes away.
    const end = (error: unknown) => {
      teardown();
      fail(error);
    };

    (async () => {
      try {
        for (let i = 0; i < 30 && !context && !disposed; i++) {
          context = canvasRef.current?.getContext("webgpu") ?? null;
          if (!context) await new Promise((r) => requestAnimationFrame(r));
        }
        if (disposed) return;
        if (!context) throw new Error("No WebGPU canvas context");
        mark("canvas");
        const c = context.canvas as unknown as { clientWidth: number; clientHeight: number };
        if (size.width <= 1) applySize(c.clientWidth, c.clientHeight);
        const before = losses;
        try {
          await buildRenderer();
        } catch (error) {
          // A loss reported right after this build failed has its own recovery, which builds the renderer.
          if (before === losses) throw error;
        }
        // After a device lost during startup, `setup` waits for the newest recovery's renderer.
        while (recovering) await recovering;
        if (disposed) return;
        cleanup = await live.current.setup(api);
        mark("setup");
        if (disposed) {
          cleanup?.();
          return;
        }
        started = true;
        start();
      } catch (error) {
        if (!disposed) end(error);
      }
    })();

    return teardown;
    // The scene is built once per mount; remount (key) to rebuild it.
  }, []);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    resize.current?.(width, height);
  };

  if (failed != null) {
    return <Still poster={poster} label={label} style={style} onRetry={onRetry} />;
  }
  return (
    <View style={[styles.fill, style]} onLayout={onLayout} collapsable={false}>
      {/* The label sits on the canvas only, so HUD controls in children stay reachable with VoiceOver. */}
      <View
        style={StyleSheet.absoluteFill}
        accessible={label != null}
        accessibilityRole={label != null ? "image" : undefined}
        accessibilityLabel={label}
      >
        <Canvas ref={canvasRef} style={StyleSheet.absoluteFill} />
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
  fallback: { backgroundColor: "#1c1c1e" },
  retry: {
    position: "absolute",
    bottom: 48,
    alignSelf: "center",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  retryText: { fontSize: 13, color: "#ffffff" },
});
