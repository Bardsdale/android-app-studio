import { DarkTheme, DefaultTheme, type Theme } from "expo-router";
import { colorScheme, useColorScheme } from "nativewind";
import { type ColorValue, DynamicColorIOS, Platform, StyleSheet } from "react-native";

export { innerRadius, radius } from "./radius";

// Spacing steps in pt; the same names as the Tailwind spacing tokens.
export const space = { inline: 4, stack: 8, item: 12, inset: 16, margin: 20, group: 32, pause: 48, hero: 96 } as const;

// One device pixel: the width of every separator line (`border-hairline`, `h-hairline` in classes).
export const hairline = StyleSheet.hairlineWidth;

// Hex mirror of the RGB channels in global.css — change a token in both places.
// Topple's idea: painted wooden toy blocks on a sunlit plywood floor; the ball wears the colour you are after.
export const palette = {
  light: {
    background: "#efe0bf",
    foreground: "#2b2117",
    card: "#fffaf0",
    cardForeground: "#2b2117",
    primary: "#c2371f",
    primaryForeground: "#ffffff",
    secondary: "#eadfc9",
    secondaryForeground: "#2b2117",
    muted: "#eadfc9",
    mutedForeground: "#6b5d4c",
    destructive: "#b3261e",
    destructiveForeground: "#ffffff",
    border: "#e3d7c0",
    input: "#eadfc9",
  },
  dark: {
    background: "#1e1810",
    foreground: "#fff4de",
    card: "#2c2419",
    cardForeground: "#fff4de",
    primary: "#ff8466",
    primaryForeground: "#2a0d05",
    secondary: "#3a3023",
    secondaryForeground: "#fff4de",
    muted: "#3a3023",
    mutedForeground: "#bfae93",
    destructive: "#ff6b5e",
    destructiveForeground: "#2a0d05",
    border: "#463a2a",
    input: "#3a3023",
  },
} as const;

export type ColorScheme = keyof typeof palette;
export type ThemeColors = (typeof palette)[ColorScheme];

// NativeWind's store is what `dark:` utilities read, so hook colors and utilities cannot disagree.
export function useAppColorScheme(): ColorScheme {
  return useColorScheme().colorScheme === "dark" ? "dark" : "light";
}

export function useThemeColors(): ThemeColors {
  return palette[useAppColorScheme()];
}

/**
 * A color with a light and a dark value, for style props on every platform (`DynamicColorIOS` throws on Android).
 *
 * iOS swaps it natively when the appearance changes. Android and web return the value for the scheme at the time
 * of the call, so call it while rendering a component that re-renders on a scheme change (one using `useThemeColors`).
 */
export function dynamicColor(light: string, dark: string): ColorValue {
  if (Platform.OS === "ios") return DynamicColorIOS({ light, dark });
  return colorScheme.get() === "dark" ? dark : light;
}

function navigationTheme(scheme: ColorScheme, base: Theme): Theme {
  const colors = palette[scheme];
  return {
    ...base,
    colors: {
      primary: colors.primary,
      background: colors.background,
      card: colors.card,
      text: colors.foreground,
      border: colors.border,
      notification: colors.destructive,
    },
  };
}

export const navigationThemes: Record<ColorScheme, Theme> = {
  light: navigationTheme("light", DefaultTheme),
  dark: navigationTheme("dark", DarkTheme),
};
