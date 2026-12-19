
## Game (expo/)
- Game rules (level layout, rolling, hits, lives, rounds) live in `expo/lib/game/sim.ts`, with no React or three.js imports, and are covered by `bun test` in `expo/lib/game/sim.test.ts`. Why: the rules can be proven without a phone.
- The 3D view is drawn only through `Scene3D` from `@/components/three`, in `expo/components/game/GameScene.tsx`; React state is written from the frame loop only on game events. Why: Scene3D is the supported phone renderer and per-frame state writes stall it.
- Sound goes through `expo/lib/game/sound.ts`, which does nothing when the audio module is missing. Why: a missing native module must not crash the app.
