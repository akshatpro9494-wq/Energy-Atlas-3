import React, { useEffect, useRef, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';

export const ATLAS_EASE = [0.16, 1, 0.3, 1] as const;

export const ATLAS_SPRING = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 32,
  mass: 0.85,
};

interface AnimatedNumberProps {
  value: number;
  format: (value: number) => string;
  durationMs?: number;
  className?: string;
}

/**
 * Smoothly interpolates displayed numbers at the native display refresh rate
 * (60 Hz, 120 Hz, etc.) using requestAnimationFrame. Always settles strictly to
 * the exact authoritative numeric value and never alters calculation math.
 */
export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  format,
  durationMs = 420,
  className,
}) => {
  const prefersReduced = useReducedMotion();
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeTarget);
  const currentRef = useRef<number>(safeTarget);

  useEffect(() => {
    if (prefersReduced || durationMs <= 0 || Math.abs(currentRef.current - safeTarget) < 1e-6) {
      currentRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    const from = currentRef.current;
    const delta = safeTarget - from;
    const startTime = performance.now();
    let frameId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Ease-out exponential settling curve
      const eased = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      const next = progress === 1 ? safeTarget : from + delta * eased;
      currentRef.current = next;
      setDisplayValue(next);
      if (progress < 1) {
        frameId = window.requestAnimationFrame(tick);
      }
    };

    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [safeTarget, durationMs, prefersReduced]);

  return <span className={className ? `tabular-nums ${className}` : 'tabular-nums'}>{format(displayValue)}</span>;
};

interface AtlasRevealProps {
  children: React.ReactNode;
  delay?: number;
  y?: number;
  className?: string;
  immediate?: boolean;
}

/**
 * Compositor-only (transform + opacity) entrance reveal.
 * Zero-latency visibility under prefers-reduced-motion.
 */
export const AtlasReveal: React.FC<AtlasRevealProps> = ({
  children,
  delay = 0,
  y = 14,
  className = '',
  immediate = false,
}) => {
  const prefersReduced = useReducedMotion();

  if (prefersReduced) {
    return <div className={className}>{children}</div>;
  }

  if (immediate) {
    return (
      <m.div
        initial={{ opacity: 0, y }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, delay, ease: ATLAS_EASE }}
        className={className}
      >
        {children}
      </m.div>
    );
  }

  return (
    <m.div
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration: 0.46, delay, ease: ATLAS_EASE }}
      className={className}
    >
      {children}
    </m.div>
  );
};

interface SpringProgressBarProps {
  percent: number;
  trackClassName?: string;
  fillClassName?: string;
  heightClassName?: string;
  ariaLabel?: string;
  roleProgress?: boolean;
}

/**
 * GPU-accelerated horizontal progress bar driven strictly by transform: scaleX().
 */
export const SpringProgressBar: React.FC<SpringProgressBarProps> = ({
  percent,
  trackClassName = 'bg-[#E2EBD6]',
  fillClassName = 'bg-[#193C31]',
  heightClassName = 'h-2.5',
  ariaLabel,
  roleProgress = true,
}) => {
  const clamped = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const prefersReduced = useReducedMotion();

  return (
    <div
      className={`w-full rounded-full overflow-hidden ${heightClassName} ${trackClassName}`}
      role={roleProgress ? 'progressbar' : undefined}
      aria-valuenow={roleProgress ? Math.round(clamped) : undefined}
      aria-valuemin={roleProgress ? 0 : undefined}
      aria-valuemax={roleProgress ? 100 : undefined}
      aria-label={ariaLabel}
    >
      <m.div
        initial={prefersReduced ? { scaleX: clamped / 100 } : { scaleX: 0 }}
        animate={{ scaleX: clamped / 100 }}
        transition={
          prefersReduced
            ? { duration: 0 }
            : { type: 'spring', stiffness: 220, damping: 28, mass: 0.9 }
        }
        style={{ transformOrigin: 'left center' }}
        className={`h-full w-full rounded-full ${fillClassName}`}
      />
    </div>
  );
};

/**
 * Subtle organic topographic elevation contours evocative of natural landscapes
 * and cartographic energy atlases. Pure inline SVG, zero external assets.
 */
export const TopographicBackdrop: React.FC<{
  variant?: 'light' | 'dark';
  className?: string;
}> = ({ variant = 'light', className = '' }) => {
  const stroke = variant === 'dark' ? '#D6E7BA' : '#648575';
  const opacity = variant === 'dark' ? 0.09 : 0.1;

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1200 520"
      preserveAspectRatio="xMidYMid slice"
      className={`pointer-events-none select-none ${className}`}
    >
      <g fill="none" stroke={stroke} strokeOpacity={opacity} strokeWidth="1.2">
        <path d="M-80 420 C 180 340, 310 470, 560 360 C 810 250, 960 110, 1280 170" />
        <path d="M-80 365 C 190 290, 330 410, 575 305 C 820 200, 975 75, 1280 125" />
        <path d="M-80 310 C 205 240, 355 350, 595 250 C 835 150, 990 40, 1280 80" />
        <path d="M-80 255 C 225 190, 380 290, 615 195 C 850 100, 1005 5, 1280 35" />
        <path d="M-80 475 C 165 395, 295 520, 545 415 C 795 310, 945 160, 1280 220" />
        <path d="M120 550 C 370 430, 590 460, 820 330 C 1010 225, 1110 215, 1280 280" />
      </g>
    </svg>
  );
};
