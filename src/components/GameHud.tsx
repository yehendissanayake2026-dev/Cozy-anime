import {
  Check,
  List,
  Mail,
  Music,
  Play,
  RotateCcw,
  Shirt,
  Smile,
  Sun,
  VolumeX,
} from 'lucide-react';
import { HudSnapshot } from '../game/engine';
import { DELIVERY_STOPS } from '../game/planet';
import {
  COURIER_OUTFITS,
  TOTAL_DELIVERIES,
  TOTAL_STAMPS,
  TimeMood,
  formatClock,
  isDelivered,
} from '../game/state';
import { MobileControls } from './MobileControls';

interface GameHudProps {
  snapshot: HudSnapshot;
  onStart: () => void;
  onRestart: () => void;
  onTitle: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onCycleOutfit: () => void;
  onWave: () => void;
  onInteract: () => void;
  onDismissDialogue: () => void;
  onKeepExploring: () => void;
  onSetMood: (mood: TimeMood) => void;
  onTouchMove: (x: number, y: number) => void;
  onJumpStart: () => void;
  onJumpEnd: () => void;
}

const MOOD_OPTIONS: { id: TimeMood; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'morning', label: 'Morning' },
  { id: 'golden', label: 'Golden' },
  { id: 'sunset', label: 'Sunset' },
];

export function GameHud({
  snapshot,
  onStart,
  onRestart,
  onTitle,
  onTogglePause,
  onToggleMute,
  onCycleOutfit,
  onWave,
  onInteract,
  onDismissDialogue,
  onKeepExploring,
  onSetMood,
  onTouchMove,
  onJumpStart,
  onJumpEnd,
}: GameHudProps) {
  const { state, nearbyStop, targetStop, targetDistanceM, targetBearingRad } = snapshot;
  const delivered = state.deliveredIds.length;
  const stamps = state.collectedStampIds.length;
  const bearingDeg = (targetBearingRad * 180) / Math.PI;
  const activeOutfit = COURIER_OUTFITS[state.outfitIndex] ?? COURIER_OUTFITS[0];

  // Title Screen
  if (state.mode === 'title') {
    return (
      <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-5 sm:p-9 lg:p-11">
        <div className="flex flex-col items-start gap-4 max-w-md pointer-events-auto">
          <div className="comic-card rounded-2xl px-4 py-3.5 sm:px-5 sm:py-4 flex items-center gap-3.5">
            <svg
              width="52"
              height="52"
              viewBox="0 0 64 64"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect
                x="4"
                y="6"
                width="56"
                height="52"
                rx="10"
                fill="#f7f6f0"
                stroke="#1c2328"
                strokeWidth="4"
              />
              <rect
                x="11"
                y="13"
                width="42"
                height="38"
                rx="5"
                fill="#df6b3c"
                stroke="#1c2328"
                strokeWidth="3"
              />
              <path
                d="M15 20L32 34L49 20"
                stroke="#f7f6f0"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="32" cy="37" r="6" fill="#dba041" stroke="#1c2328" strokeWidth="2.5" />
            </svg>
            <div>
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#1c2328] leading-none">
                Parcel Post
              </h1>
              <p className="mt-1 text-xs sm:text-sm font-semibold text-[#475359]">
                Six letters around a tiny harbor world
              </p>
            </div>
          </div>

          <button
            type="button"
            data-start="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onStart();
            }}
            className="comic-btn inline-flex items-center gap-2.5 px-7 py-3 rounded-xl bg-[#df6b3c] hover:bg-[#cc5b2e] text-[#f7f6f0] font-display font-bold text-base tracking-wide cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1c2328]"
          >
            <Play className="w-4 h-4 fill-current" aria-hidden="true" />
            <span>Play</span>
          </button>
        </div>

        <p className="desktop-hint self-center text-center text-xs sm:text-sm font-bold text-[#1c2328] comic-card px-4 py-1.5 rounded-lg">
          WASD Walk · Shift Run · Space Hop · E Deliver · Q Wave · Drag Camera
        </p>
        <p className="mobile-hint self-center text-center text-xs font-bold text-[#1c2328] comic-card px-3.5 py-1.5 rounded-lg">
          Joystick Move · Push Far to Run · Arrow Hop · Drag Sky to Look
        </p>
      </div>
    );
  }

  // Playing HUD + Pause/Manifest + Victory Postcard
  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-4 sm:p-5">
      {/* Top-Left: Compact Comic-Inked Postal Counter */}
      <div className="flex items-start justify-between gap-3">
        <div className="comic-card rounded-xl px-3.5 py-2 sm:px-4 sm:py-2.5 pointer-events-auto min-w-[168px]">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-2xl sm:text-3xl font-bold text-[#1c2328] tabular-nums leading-none">
              {delivered}
              <span className="text-[#5e6c73] text-lg font-bold">/{TOTAL_DELIVERIES}</span>
            </span>
            <span className="text-xs font-bold text-[#475359] tracking-wide">
              Delivered
            </span>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-bold text-[#475359] tabular-nums border-t-2 border-[#1c2328]/15 pt-1.5">
            {targetStop ? (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                  className="shrink-0 transition-transform duration-150"
                  style={{ transform: `rotate(${bearingDeg}deg)` }}
                >
                  <path
                    d="M12 2L19 20L12 16L5 20L12 2Z"
                    fill="#df6b3c"
                    stroke="#1c2328"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="text-[#1c2328] truncate max-w-[115px] sm:max-w-[150px]">
                  {targetStop.name}
                </span>
                <span aria-hidden="true">·</span>
                <span>{Math.round(targetDistanceM)}m</span>
              </span>
            ) : (
              <span className="text-[#2f7f82] whitespace-nowrap">All delivered</span>
            )}
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="whitespace-nowrap">Stamps {stamps}/{TOTAL_STAMPS}</span>
          </div>
        </div>
      </div>

      {/* Right-Edge Stacked Square Comic Icon Buttons (matching screenshot layout) */}
      <div className="fixed right-3.5 sm:right-5 top-4 sm:top-5 bottom-4 sm:bottom-5 z-10 pointer-events-none flex flex-col justify-between items-end">
        <button
          type="button"
          tabIndex={-1}
          aria-label="Delivery checklist (P)"
          title="Delivery checklist (P)"
          onClick={(e) => {
            e.currentTarget.blur();
            onTogglePause();
          }}
          className="pointer-events-auto w-12 h-12 rounded-xl comic-btn bg-[#f7f6f0] hover:bg-[#ebe8dc] flex items-center justify-center text-[#1c2328] cursor-pointer"
        >
          <List className="w-6 h-6 stroke-[2.5]" aria-hidden="true" />
        </button>

        <div className="flex flex-col gap-2.5 pointer-events-auto">
          <button
            type="button"
            tabIndex={-1}
            aria-label={state.muted ? 'Unmute audio (M)' : 'Mute audio (M)'}
            title={state.muted ? 'Unmute (M)' : 'Music (M)'}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            className="w-12 h-12 rounded-xl comic-btn bg-[#f7f6f0] hover:bg-[#ebe8dc] flex items-center justify-center text-[#1c2328] cursor-pointer"
          >
            {state.muted ? (
              <VolumeX className="w-6 h-6 stroke-[2.5]" aria-hidden="true" />
            ) : (
              <Music className="w-6 h-6 stroke-[2.5]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label={`Change outfit (${activeOutfit.name})`}
            title={`Outfit: ${activeOutfit.name}`}
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleOutfit();
            }}
            className="w-12 h-12 rounded-xl comic-btn bg-[#f7f6f0] hover:bg-[#ebe8dc] flex items-center justify-center cursor-pointer"
          >
            <Shirt
              className="w-6 h-6 stroke-[2.5]"
              style={{ color: '#1c2328', fill: activeOutfit.jacketColor }}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Wave emote (Q)"
            title="Wave emote (Q)"
            onClick={(e) => {
              e.currentTarget.blur();
              onWave();
            }}
            className="w-12 h-12 rounded-xl comic-btn bg-[#f7f6f0] hover:bg-[#ebe8dc] flex items-center justify-center text-[#1c2328] cursor-pointer"
          >
            <Smile className="w-6 h-6 stroke-[2.5]" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Bottom Area: Contextual Interact Prompt OR Dialogue Postcard */}
      <div className="flex flex-col items-center gap-3 pb-1 pr-14 sm:pr-0">
        {state.mode === 'playing' && state.activeDialogue && (
          <div
            role="dialog"
            aria-label={`Message from ${state.activeDialogue.npcName}`}
            className="comic-card rounded-2xl p-5 max-w-md w-full pointer-events-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="text-2xl leading-none" aria-hidden="true">
                  {state.activeDialogue.emoji}
                </span>
                <div>
                  <h2 className="font-display text-xl font-bold text-[#1c2328] leading-tight">
                    {state.activeDialogue.npcName}
                  </h2>
                  <p className="text-xs font-bold text-[#526066]">
                    {state.activeDialogue.npcRole} · {state.activeDialogue.landmarkName}
                  </p>
                </div>
              </div>
              <span className="text-xs font-bold text-[#df6b3c] whitespace-nowrap">
                {state.activeDialogue.parcelTitle}
              </span>
            </div>

            <div className="mt-3.5 space-y-2 text-sm font-medium text-[#1c2328] leading-relaxed">
              <p>{state.activeDialogue.lines[0]}</p>
              <p className="text-[#475359]">{state.activeDialogue.lines[1]}</p>
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onDismissDialogue();
                }}
                className="comic-btn px-4 py-2 rounded-xl bg-[#df6b3c] hover:bg-[#cc5b2e] text-[#f7f6f0] text-sm font-bold cursor-pointer"
              >
                Continue (E)
              </button>
            </div>
          </div>
        )}

        {state.mode === 'playing' && !state.activeDialogue && nearbyStop && (
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onInteract();
            }}
            className="desktop-hint pointer-events-auto inline-flex items-center gap-2.5 comic-btn bg-[#f7f6f0] hover:bg-[#ebe8dc] rounded-xl px-4 py-2.5 text-sm font-bold text-[#1c2328] cursor-pointer"
          >
            <Mail className="w-4 h-4 text-[#df6b3c] stroke-[2.5]" aria-hidden="true" />
            <span>
              {nearbyStop.isHub
                ? `Talk to ${nearbyStop.npcName} (E)`
                : isDelivered(state, nearbyStop.id)
                  ? `Wave to ${nearbyStop.npcName} (E)`
                  : `Deliver to ${nearbyStop.npcName} (E)`}
            </span>
          </button>
        )}
      </div>

      {/* Mobile Touch Controls (virtual thumbstick + Hop + quick Action) */}
      {state.mode === 'playing' && !state.activeDialogue && (
        <MobileControls
          onMove={onTouchMove}
          onJumpStart={onJumpStart}
          onJumpEnd={onJumpEnd}
          interactLabel={
            nearbyStop
              ? nearbyStop.isHub
                ? `Talk to ${nearbyStop.npcName}`
                : isDelivered(state, nearbyStop.id)
                  ? `Wave to ${nearbyStop.npcName}`
                  : `Deliver to ${nearbyStop.npcName}`
              : null
          }
          onInteract={onInteract}
        />
      )}

      {/* Delivery Checklist / Pause Modal */}
      {state.mode === 'paused' && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-[#1c2328]/35 p-4 pointer-events-auto">
          <div
            role="dialog"
            aria-label="Delivery Checklist"
            className="comic-card rounded-2xl p-5 sm:p-6 max-w-md w-full max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#1c2328] leading-tight">
                  Delivery Route
                </h2>
                <p className="mt-0.5 text-xs font-bold text-[#475359] tabular-nums">
                  {delivered}/{TOTAL_DELIVERIES} delivered · Stamps {stamps}/{TOTAL_STAMPS} · {formatClock(state.elapsedSeconds)}
                </p>
              </div>
              <span className="text-xs font-bold text-[#1c2328] bg-[#e9e6d8] border-2 border-[#1c2328] px-2.5 py-1 rounded-lg whitespace-nowrap">
                {activeOutfit.name}
              </span>
            </div>

            <ul className="mt-3.5 space-y-1.5">
              {DELIVERY_STOPS.map((stop) => {
                const done = isDelivered(state, stop.id);
                return (
                  <li
                    key={stop.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border-2 border-[#1c2328] text-xs font-bold ${
                      done ? 'bg-[#dff3ea] text-[#1c2328]' : 'bg-[#ffffff] text-[#1c2328]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-5 h-5 rounded-md border-2 border-[#1c2328] flex items-center justify-center shrink-0 ${
                          done ? 'bg-[#50b494] text-[#f7f6f0]' : 'bg-[#f7f6f0]'
                        }`}
                        aria-hidden="true"
                      >
                        {done && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </span>
                      <span className={`truncate ${done ? 'line-through opacity-75' : ''}`}>
                        {stop.name}
                      </span>
                    </div>
                    <span className="text-[#526066] whitespace-nowrap">{stop.npcName}</span>
                  </li>
                );
              })}
            </ul>

            <div className="mt-4 pt-3.5 border-t-2 border-[#1c2328]/15">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#475359] mb-2">
                <Sun className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                <span>Time of Day</span>
              </div>
              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#e7e4d5] border-2 border-[#1c2328]">
                {MOOD_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSetMood(opt.id)}
                    className={`px-2 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      state.timeMood === opt.id
                        ? 'bg-[#df6b3c] text-[#f7f6f0]'
                        : 'text-[#1c2328] hover:bg-[#f7f6f0]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={onTogglePause}
                className="comic-btn w-full py-2.5 rounded-xl bg-[#df6b3c] hover:bg-[#cc5b2e] text-[#f7f6f0] text-sm font-bold cursor-pointer"
              >
                Resume
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onRestart}
                  className="comic-btn py-2 rounded-xl bg-[#f7f6f0] hover:bg-[#ebe8dc] text-[#1c2328] text-sm font-bold cursor-pointer"
                >
                  Restart
                </button>
                <button
                  type="button"
                  onClick={onTitle}
                  className="comic-btn py-2 rounded-xl bg-[#f7f6f0] hover:bg-[#ebe8dc] text-[#1c2328] text-sm font-bold cursor-pointer"
                >
                  Title
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Victory Postcard Modal */}
      {state.mode === 'gameover' && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-[#1c2328]/42 p-4 pointer-events-auto">
          <div
            role="dialog"
            aria-label="Route Complete"
            className="comic-card rounded-2xl p-6 sm:p-7 max-w-md w-full"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-3xl font-bold text-[#1c2328] leading-tight">
                  Round Complete
                </h2>
                <p className="mt-1 text-sm font-medium text-[#475359]">
                  Every neighbor received their letter before nightfall.
                </p>
              </div>
              <span className="text-3xl leading-none" aria-hidden="true">
                💌
              </span>
            </div>

            <div className="mt-5 grid grid-cols-3 gap-3 border-y-2 border-[#1c2328]/15 py-4">
              <div>
                <div className="font-display text-2xl font-bold text-[#1c2328] tabular-nums">
                  {formatClock(state.victoryTimeSeconds ?? state.elapsedSeconds)}
                </div>
                <div className="text-xs font-bold text-[#475359]">Clear Time</div>
              </div>
              <div>
                <div className="font-display text-2xl font-bold text-[#1c2328] tabular-nums">
                  {delivered}/{TOTAL_DELIVERIES}
                </div>
                <div className="text-xs font-bold text-[#475359]">Delivered</div>
              </div>
              <div>
                <div className="font-display text-2xl font-bold text-[#1c2328] tabular-nums">
                  {stamps}/{TOTAL_STAMPS}
                </div>
                <div className="text-xs font-bold text-[#475359]">Stamps</div>
              </div>
            </div>

            <div className="mt-5 flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={onKeepExploring}
                className="comic-btn flex-1 py-2.5 rounded-xl bg-[#f7f6f0] hover:bg-[#ebe8dc] text-[#1c2328] text-sm font-bold cursor-pointer"
              >
                Keep Exploring
              </button>
              <button
                type="button"
                data-start="true"
                onClick={onRestart}
                className="comic-btn flex-1 inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#df6b3c] hover:bg-[#cc5b2e] text-[#f7f6f0] text-sm font-bold cursor-pointer"
              >
                <RotateCcw className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
                <span>Play Again</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
