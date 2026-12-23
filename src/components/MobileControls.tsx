import React, { useRef, useState } from 'react';
import { ArrowUp, Mail } from 'lucide-react';

interface MobileControlsProps {
  onMove: (x: number, y: number) => void;
  onJumpStart: () => void;
  onJumpEnd: () => void;
  interactLabel: string | null;
  onInteract: () => void;
}

const MAX_RADIUS = 38;

export function MobileControls({
  onMove,
  onJumpStart,
  onJumpEnd,
  interactLabel,
  onInteract,
}: MobileControlsProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const activePointerId = useRef<number | null>(null);
  const [knob, setKnob] = useState<{ x: number; y: number; active: boolean; sprinting: boolean }>({
    x: 0,
    y: 0,
    active: false,
    sprinting: false,
  });

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > MAX_RADIUS) {
      dx = (dx / dist) * MAX_RADIUS;
      dy = (dy / dist) * MAX_RADIUS;
    }
    const nx = dx / MAX_RADIUS;
    const ny = -dy / MAX_RADIUS; // +y is forward (up on screen)
    const sprinting = Math.hypot(nx, ny) > 0.86;
    setKnob({ x: dx, y: dy, active: true, sprinting });
    onMove(nx, ny);
  };

  const resetStick = () => {
    activePointerId.current = null;
    setKnob({ x: 0, y: 0, active: false, sprinting: false });
    onMove(0, 0);
  };

  const handlePadDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (activePointerId.current !== null) return;
    activePointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePadMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== e.pointerId) return;
    e.stopPropagation();
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePadUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== e.pointerId) return;
    e.stopPropagation();
    resetStick();
  };

  return (
    <div className="touch-controls fixed inset-x-0 bottom-0 z-10 pointer-events-none justify-between items-end px-4 pb-5">
      {/* Left: Virtual Comic Thumbstick */}
      <div
        ref={padRef}
        role="application"
        aria-label="Movement joystick"
        onPointerDown={handlePadDown}
        onPointerMove={handlePadMove}
        onPointerUp={handlePadUp}
        onPointerCancel={handlePadUp}
        className="pointer-events-auto relative w-28 h-28 rounded-full bg-[#f7f6f0]/75 border-[2.5px] border-[#1c2328] shadow-[3px_3px_0px_#1c2328] touch-none flex items-center justify-center"
      >
        {/* Subtle cardinal direction ticks */}
        <span className="absolute top-2.5 w-1.5 h-1.5 rounded-full bg-[#1c2328]/45" aria-hidden="true" />
        <span className="absolute bottom-2.5 w-1.5 h-1.5 rounded-full bg-[#1c2328]/45" aria-hidden="true" />
        <span className="absolute left-2.5 w-1.5 h-1.5 rounded-full bg-[#1c2328]/45" aria-hidden="true" />
        <span className="absolute right-2.5 w-1.5 h-1.5 rounded-full bg-[#1c2328]/45" aria-hidden="true" />

        <div
          aria-hidden="true"
          className={`w-12 h-12 rounded-full border-[2.5px] border-[#1c2328] shadow-[2px_2px_0px_#1c2328] transition-colors ${
            knob.sprinting
              ? 'bg-[#df6b3c]'
              : knob.active
                ? 'bg-[#50b494]'
                : 'bg-[#f7f6f0]'
          }`}
          style={{
            transform: `translate(${knob.x}px, ${knob.y}px)`,
          }}
        />
      </div>

      {/* Right: Hop & Optional Quick-Interact Buttons (clear of right-edge icon stack) */}
      <div className="pointer-events-none flex flex-col items-end gap-2.5 mr-[58px]">
        {interactLabel && (
          <button
            type="button"
            aria-label={interactLabel}
            onPointerDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              onInteract();
            }}
            className="pointer-events-auto comic-btn h-12 px-3.5 rounded-full bg-[#df6b3c] hover:bg-[#cc5b2e] text-[#f7f6f0] inline-flex items-center gap-1.5 text-xs font-bold touch-none cursor-pointer"
          >
            <Mail className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
            <span>Action</span>
          </button>
        )}

        <button
          type="button"
          aria-label="Hop (Jump)"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            onJumpStart();
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            onJumpEnd();
          }}
          onPointerCancel={(e) => {
            e.stopPropagation();
            onJumpEnd();
          }}
          className="pointer-events-auto comic-btn w-14 h-14 rounded-full bg-[#f7f6f0] hover:bg-[#ebe8dc] text-[#1c2328] flex items-center justify-center touch-none cursor-pointer"
        >
          <ArrowUp className="w-7 h-7 stroke-[2.75]" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
