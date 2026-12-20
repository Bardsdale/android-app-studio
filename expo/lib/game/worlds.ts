// How each world looks: its sky and light, its ground, its water and the five colours of its blocks.
// Plain data, so the stage list and the 3D scene read the same colours.
import { STAGES_PER_WORLD } from "./sim";

export type Paint = { name: string; hex: string };

const P = {
  red: { name: "Red", hex: "#d8402f" },
  blue: { name: "Blue", hex: "#2f6fd0" },
  yellow: { name: "Yellow", hex: "#f0b92a" },
  green: { name: "Green", hex: "#3fa35a" },
  purple: { name: "Purple", hex: "#8a55c8" },
  orange: { name: "Orange", hex: "#ee7d22" },
  pink: { name: "Pink", hex: "#e85c9a" },
  white: { name: "White", hex: "#f2eee4" },
  black: { name: "Black", hex: "#33303a" },
  lime: { name: "Lime", hex: "#a6d23c" },
} satisfies Record<string, Paint>;

export type World = {
  name: string;
  look: {
    zenith: string;
    horizon: string;
    ground: string;
    sun: string;
    sunElevation: number;
    sunAzimuth: number;
    haze: number;
  };
  /** The ground in the valleys and on the hilltops. */
  low: string;
  high: string;
  /** The damp band where ground meets water. */
  shore: string;
  wall: string;
  water: string;
  /** The contact shade under blocks and the ball. */
  shade: string;
  /** The pale band round the ball. */
  stripe: string;
  colors: readonly [Paint, Paint, Paint, Paint, Paint];
};

export const WORLDS: readonly World[] = [
  {
    name: "Dunes",
    look: { zenith: "#5f9fe0", horizon: "#f3e3c3", ground: "#e2c592", sun: "#fff0d2", sunElevation: 42, sunAzimuth: -40, haze: 0.45 },
    low: "#d6b880",
    high: "#eed6a6",
    shore: "#b3935f",
    wall: "#b08d5e",
    water: "#35b3c2",
    shade: "#3a2610",
    stripe: "#f6ead0",
    colors: [P.red, P.blue, P.green, P.purple, P.black],
  },
  {
    name: "Meadow",
    look: { zenith: "#4f97e6", horizon: "#e1f0df", ground: "#8dbb6b", sun: "#fff4d6", sunElevation: 52, sunAzimuth: -35, haze: 0.4 },
    low: "#7aa958",
    high: "#a8cf80",
    shore: "#668750",
    wall: "#8a6a45",
    water: "#3f8fd8",
    shade: "#1f3314",
    stripe: "#f4f6e4",
    colors: [P.red, P.yellow, P.purple, P.orange, P.white],
  },
  {
    name: "Snowfield",
    look: { zenith: "#7fb4e8", horizon: "#eef4fa", ground: "#dfe8f2", sun: "#fff6e8", sunElevation: 28, sunAzimuth: -45, haze: 0.5 },
    low: "#c9d8ea",
    high: "#eef3f9",
    shore: "#a3bbd6",
    wall: "#7d93ad",
    water: "#4f9dc8",
    shade: "#2c3f5a",
    stripe: "#ffffff",
    colors: [P.red, P.green, P.orange, P.blue, P.black],
  },
  {
    name: "Sunset shore",
    look: { zenith: "#5a5fb0", horizon: "#ffb37a", ground: "#e0a37c", sun: "#ffb46e", sunElevation: 14, sunAzimuth: -50, haze: 0.5 },
    low: "#cc8f70",
    high: "#ecba92",
    shore: "#a46c58",
    wall: "#8d5b4c",
    water: "#5f7fc4",
    shade: "#40202a",
    stripe: "#fff0dc",
    colors: [P.blue, P.white, P.green, P.purple, P.black],
  },
  {
    name: "Moonlight",
    look: { zenith: "#0f1638", horizon: "#3a4a7a", ground: "#2f3a5c", sun: "#b9cdfa", sunElevation: 55, sunAzimuth: -30, haze: 0.4 },
    low: "#2a3454",
    high: "#47557f",
    shore: "#1f2742",
    wall: "#5a668f",
    water: "#1f5a8a",
    shade: "#0a0e20",
    stripe: "#dfe7ff",
    colors: [P.yellow, P.pink, P.white, P.orange, P.lime],
  },
  {
    name: "Red canyon",
    look: { zenith: "#6aa2d8", horizon: "#f6dcc0", ground: "#c98a5a", sun: "#ffe2b8", sunElevation: 32, sunAzimuth: -40, haze: 0.45 },
    low: "#b5734a",
    high: "#dfa572",
    shore: "#8a5638",
    wall: "#6e4630",
    water: "#3f9aa8",
    shade: "#3a1c0c",
    stripe: "#fbe9d2",
    colors: [P.blue, P.yellow, P.white, P.purple, P.green],
  },
];

export function worldOf(stage: number): World {
  return WORLDS[Math.min(WORLDS.length - 1, Math.floor((Math.max(1, stage) - 1) / STAGES_PER_WORLD))];
}
