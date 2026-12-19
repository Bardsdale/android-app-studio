import { StatusBar } from "expo-status-bar";

import { GameScene } from "@/components/game/GameScene";

export default function PlayScreen() {
  return (
    <>
      <StatusBar style="dark" />
      <GameScene />
    </>
  );
}
