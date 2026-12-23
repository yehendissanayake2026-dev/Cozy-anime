import { useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { HudSnapshot, PlanetGameEngine } from './game/engine';
import { createInitialGameState } from './game/state';

function createInitialSnapshot(autostart: boolean): HudSnapshot {
  return {
    state: createInitialGameState(autostart),
    nearbyStop: null,
    targetStop: null,
    targetDistanceM: 0,
    targetBearingRad: 0,
    backend: 'webgl',
    courierDistanceTraveled: 0,
  };
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<PlanetGameEngine | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<HudSnapshot>(() => {
    const autostart =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('autostart') === '1';
    return createInitialSnapshot(autostart);
  });

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const autostart = new URLSearchParams(window.location.search).get('autostart') === '1';
    const engine = new PlanetGameEngine(mount, autostart, (next) => {
      setSnapshot(next);
    });
    engineRef.current = engine;

    void engine.init().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Unable to start 3D renderer';
      setInitError(msg);
    });

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#77d2c6]">
      <div
        ref={mountRef}
        data-testid="game-canvas-host"
        className="absolute inset-0 w-full h-full"
      />

      {initError ? (
        <div className="fixed inset-0 z-30 flex items-center justify-center p-6">
          <div className="comic-card rounded-2xl p-6 max-w-md w-full text-center">
            <h1 className="font-display text-2xl font-bold text-[#1c2328]">
              Parcel Post
            </h1>
            <p className="mt-2 text-sm text-[#655245]">
              Your browser could not start WebGPU or WebGL rendering. {initError}
            </p>
          </div>
        </div>
      ) : (
        <GameHud
          snapshot={snapshot}
          onStart={() => engineRef.current?.startGame()}
          onRestart={() => engineRef.current?.restartGame()}
          onTitle={() => engineRef.current?.returnToTitle()}
          onTogglePause={() => engineRef.current?.togglePause()}
          onToggleMute={() => engineRef.current?.toggleMute()}
          onCycleOutfit={() => engineRef.current?.cycleOutfit()}
          onWave={() => engineRef.current?.triggerWave()}
          onInteract={() => engineRef.current?.triggerInteract()}
          onDismissDialogue={() => engineRef.current?.dismissDialogue()}
          onKeepExploring={() => engineRef.current?.keepExploring()}
          onSetMood={(mood) => engineRef.current?.setTimeMood(mood)}
          onTouchMove={(x, y) => engineRef.current?.setTouchMove(x, y)}
          onJumpStart={() => engineRef.current?.triggerJump()}
          onJumpEnd={() => engineRef.current?.releaseJump()}
        />
      )}
    </div>
  );
}
