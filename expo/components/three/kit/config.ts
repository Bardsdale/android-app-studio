/**
 * Shell-owned switches for every 3D scene. App code never changes these.
 *
 * shadowMaps: three.js directional shadow maps crash react-native-webgpu on real iPhones
 * (github.com/wcandillon/react-native-webgpu/issues/333) and lose the GPU device on the iOS simulator (Metal
 * there has no comparison samplers). Off, every scene gets blob shadows and `renderer.shadowMap.enabled` stays
 * false whatever app code sets. Flip once the crash is fixed upstream and verified on a device.
 */
export const scene3dFlags = {
  shadowMaps: false,
};

/** Retina is plenty on a phone; 3x more than doubles the pixels for no visible gain at arm's length. */
export const MAX_PIXEL_RATIO = 2;

/** Longest simulation step a frame may take, so a hitch never tunnels a body through a wall. */
export const MAX_FRAME_DT = 1 / 20;
