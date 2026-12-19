import { useEffect, useRef } from "react";

import type { Scene3DProps } from "./types";

import { Poster } from "./Poster";

export type { Look, Scene3DApi, Scene3DProps, Scene3DStats, Vec3 } from "./types";
export { blockSeams, loadGLB, makeBlades, makeWater } from "./stubs";

/** A phone whose app build has no WebGPU: the scene never builds, the poster or a plain fill shows, and `onFail` hears it once. */
export function Scene3D({ background, look, poster, label, style, children, onFail }: Scene3DProps) {
  const failed = useRef(onFail);
  failed.current = onFail;
  // StrictMode runs effects twice on mount in development; refs survive that.
  const told = useRef(false);
  useEffect(() => {
    if (told.current) return;
    told.current = true;
    failed.current?.(new Error("This app's native build has no WebGPU, so 3D can't draw"));
  }, []);
  return (
    <Poster background={background} look={look} poster={poster} label={label} style={style}>
      {children}
    </Poster>
  );
}
