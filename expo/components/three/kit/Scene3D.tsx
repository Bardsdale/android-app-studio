import type { Scene3DProps } from "./types";

import { Poster } from "./Poster";

export type { Look, Scene3DApi, Scene3DProps, Scene3DStats, Vec3 } from "./types";

/** Web (the builder's browser preview): no WebGPU, so the scene never builds (setup and frame don't run). */
export function Scene3D({ background, look, poster, label, style, children }: Scene3DProps) {
  return (
    <Poster
      background={background}
      look={look}
      poster={poster}
      label={label}
      style={style}
      notice={{
        title: "3D shows in the app",
        detail: label
          ? `Open the app on your phone to see ${label} in 3D.`
          : "Open the app on your phone to see it in 3D.",
      }}
    >
      {children}
    </Poster>
  );
}
