// The game's four sounds. Where the app has no audio support yet, every call does nothing.
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

type AudioLib = typeof import("expo-audio");
type Player = ReturnType<AudioLib["createAudioPlayer"]>;

const lib: AudioLib | null =
  Platform.OS === "web" || requireOptionalNativeModule("ExpoAudio") ? require("expo-audio") : null;

const files = {
  roll: require("../../assets/sounds/roll.wav"),
  knock: require("../../assets/sounds/knock.wav"),
  wrong: require("../../assets/sounds/wrong.wav"),
  clear: require("../../assets/sounds/clear.wav"),
} as const;

let roll: Player | null = null;
const shots: Partial<Record<"knock" | "wrong" | "clear", Player[]>> = {};
const turn = { knock: 0, wrong: 0, clear: 0 };

function quietly(run: () => void) {
  try {
    run();
  } catch {
    // Sound is a nicety: the game goes on without it.
  }
}

/** Loads the sounds and starts the rolling rumble, silent until `setRoll` raises it. */
export function startSound() {
  if (!lib || roll) return;
  quietly(() => {
    lib.setAudioModeAsync({ playsInSilentMode: false }).catch(() => {});
    roll = lib.createAudioPlayer(files.roll);
    roll.loop = true;
    roll.volume = 0;
    roll.play();
    // Three knock players, so blocks falling close together each get their crash.
    shots.knock = [0, 1, 2].map(() => lib.createAudioPlayer(files.knock));
    shots.wrong = [lib.createAudioPlayer(files.wrong)];
    shots.clear = [lib.createAudioPlayer(files.clear)];
  });
}

/** The rumble's loudness, 0..1, from how fast the ball rolls. */
export function setRoll(volume: number) {
  if (!roll) return;
  const player = roll;
  quietly(() => {
    player.volume = volume;
  });
}

export function playSound(name: "knock" | "wrong" | "clear", volume = 1) {
  const players = shots[name];
  if (!players?.length) return;
  const player = players[turn[name]++ % players.length];
  quietly(() => {
    player.volume = volume;
    player.seekTo(0).catch(() => {});
    player.play();
  });
}

/** Pauses or resumes the rumble when the app leaves or returns to the screen. */
export function pauseSound(paused: boolean) {
  if (!roll) return;
  const player = roll;
  quietly(() => (paused ? player.pause() : player.play()));
}

export function stopSound() {
  quietly(() => {
    roll?.remove();
    for (const players of Object.values(shots)) for (const player of players ?? []) player.remove();
  });
  roll = null;
  shots.knock = shots.wrong = shots.clear = undefined;
}
