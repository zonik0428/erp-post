import React, { useEffect, useRef, useState } from 'react';
import type { UiPosTotalAnimation, UiPosTotalAnimationTarget } from '../types/erp.ts';

interface PosAnimatedTotalProps {
  amount: number;
  label: string;
  animation: UiPosTotalAnimation;
  enabled?: boolean;
  formatAmount: (value: number) => string;
}

interface FloatingDelta {
  id: number;
  delta: number;
}

const VALID_ANIMATIONS: UiPosTotalAnimation[] = [
  'combo',
  'counter',
  'floating_delta',
  'pulse_box',
];

const VALID_TARGETS: UiPosTotalAnimationTarget[] = ['total', 'cobrar_button', 'both'];

export function normalizePosTotalAnimation(raw: unknown): UiPosTotalAnimation {
  return VALID_ANIMATIONS.includes(raw as UiPosTotalAnimation)
    ? (raw as UiPosTotalAnimation)
    : 'combo';
}

export function normalizePosTotalAnimationTarget(raw: unknown): UiPosTotalAnimationTarget {
  return VALID_TARGETS.includes(raw as UiPosTotalAnimationTarget)
    ? (raw as UiPosTotalAnimationTarget)
    : 'total';
}

export const POS_TOTAL_ANIMATION_OPTIONS: Array<{
  id: UiPosTotalAnimation;
  label: string;
  description: string;
}> = [
  {
    id: 'combo',
    label: 'Combinado (Por defecto)',
    description: 'Contador rápido + etiqueta flotante +S/ + destello suave en el recuadro.',
  },
  {
    id: 'counter',
    label: 'Contador digital rápido',
    description: 'El monto sube o baja suavemente hasta el nuevo total (~220 ms).',
  },
  {
    id: 'floating_delta',
    label: 'Etiqueta flotante + S/',
    description: 'Muestra cuánto sumó o restó sobre el monto y se desvanece hacia arriba.',
  },
  {
    id: 'pulse_box',
    label: 'Destello y pulso en recuadro',
    description: 'Resplandor verde (o ámbar si baja) con un salto breve en toda la caja.',
  },
];

export const POS_TOTAL_ANIMATION_TARGET_OPTIONS: Array<{
  id: UiPosTotalAnimationTarget;
  label: string;
  description: string;
}> = [
  {
    id: 'total',
    label: 'Solo Total a cobrar',
    description: 'Recomendado: vista limpia y foco en el recuadro del monto.',
  },
  {
    id: 'cobrar_button',
    label: 'Solo botón Cobrar',
    description: 'Anima directamente el botón principal de cobro.',
  },
  {
    id: 'both',
    label: 'En ambos',
    description: 'Sincroniza la animación en Total a cobrar y en el botón Cobrar.',
  },
];

function useAmountAnimation(
  amount: number,
  animation: UiPosTotalAnimation,
  enabled: boolean
) {
  const safeAmount = Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
  const mode = normalizePosTotalAnimation(animation);
  const useCounter = enabled && (mode === 'counter' || mode === 'combo');
  const useFloatingDelta = enabled && (mode === 'floating_delta' || mode === 'combo');
  const usePulseBox = enabled && (mode === 'pulse_box' || mode === 'combo');

  const [displayAmount, setDisplayAmount] = useState(safeAmount);
  const [pulseState, setPulseState] = useState<{ tick: number; direction: 'up' | 'down' } | null>(
    null
  );
  const [floatingDeltas, setFloatingDeltas] = useState<FloatingDelta[]>([]);

  const prevAmountRef = useRef<number>(safeAmount);
  const mountedRef = useRef(false);
  const deltaIdRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const displayRef = useRef<number>(safeAmount);
  displayRef.current = displayAmount;

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      prevAmountRef.current = safeAmount;
      setDisplayAmount(safeAmount);
      return;
    }

    const prev = prevAmountRef.current;
    const diff = Math.round((safeAmount - prev) * 100) / 100;
    if (Math.abs(diff) < 0.005) return;

    prevAmountRef.current = safeAmount;
    if (!enabled) {
      setDisplayAmount(safeAmount);
      setFloatingDeltas([]);
      return;
    }

    const direction: 'up' | 'down' = diff > 0 ? 'up' : 'down';

    if (usePulseBox) {
      setPulseState((curr) => ({ tick: (curr?.tick ?? 0) + 1, direction }));
    }

    let cleanupTimer: number | null = null;
    if (useFloatingDelta) {
      deltaIdRef.current += 1;
      const id = deltaIdRef.current;
      setFloatingDeltas((list) => [...list.slice(-3), { id, delta: diff }]);
      cleanupTimer = window.setTimeout(() => {
        setFloatingDeltas((list) => list.filter((item) => item.id !== id));
      }, 720);
    }

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (useCounter) {
      const startVal = displayRef.current;
      const targetVal = safeAmount;
      const durationMs = 220;
      const startedAt = performance.now();
      const step = (now: number) => {
        const elapsed = now - startedAt;
        const progress = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - progress, 3);
        const nextVal = startVal + (targetVal - startVal) * eased;
        setDisplayAmount(progress >= 1 ? targetVal : Math.round(nextVal * 100) / 100);
        if (progress < 1) {
          rafRef.current = window.requestAnimationFrame(step);
        } else {
          rafRef.current = null;
        }
      };
      rafRef.current = window.requestAnimationFrame(step);
    } else {
      setDisplayAmount(safeAmount);
    }

    return () => {
      if (cleanupTimer !== null) window.clearTimeout(cleanupTimer);
    };
  }, [safeAmount, enabled, useCounter, useFloatingDelta, usePulseBox]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  return {
    safeAmount,
    displayAmount: useCounter ? displayAmount : safeAmount,
    pulseState: usePulseBox ? pulseState : null,
    floatingDeltas: useFloatingDelta ? floatingDeltas : [],
  };
}

export const PosAnimatedTotal: React.FC<PosAnimatedTotalProps> = ({
  amount,
  label,
  animation,
  enabled = true,
  formatAmount,
}) => {
  const { displayAmount, pulseState, floatingDeltas } = useAmountAnimation(
    amount,
    animation,
    enabled
  );

  const boxPulseClass = pulseState
    ? pulseState.direction === 'up'
      ? 'pos-total-box-up'
      : 'pos-total-box-down'
    : '';

  const amountPopClass = pulseState ? 'pos-total-pop-strong' : '';

  return (
    <div
      key={pulseState ? `box_${pulseState.tick}` : 'box_init'}
      className={`pos-aurora-total-box relative mt-2 flex justify-between items-center rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-2.5 overflow-visible transition-colors ${boxPulseClass}`}
    >
      <span className="text-xs font-bold tracking-wide text-emerald-950 uppercase">{label}</span>

      <div className="relative flex flex-col items-end">
        {floatingDeltas.map((item) => (
          <span
            key={item.id}
            aria-hidden="true"
            className={`pointer-events-none absolute -top-5 right-0 whitespace-nowrap font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md shadow-xs pos-total-delta-float ${
              item.delta > 0 ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-white'
            }`}
          >
            {item.delta > 0
              ? `+${formatAmount(item.delta)}`
              : `-${formatAmount(Math.abs(item.delta))}`}
          </span>
        ))}

        <span
          key={pulseState ? `amt_${pulseState.tick}` : 'amt_init'}
          className={`pos-aurora-total-amount font-mono tabular-nums text-2xl font-bold tracking-tight text-emerald-700 origin-right ${amountPopClass}`}
        >
          {formatAmount(displayAmount)}
        </span>
      </div>
    </div>
  );
};

interface PosAnimatedCobrarButtonProps {
  amount: number;
  animation: UiPosTotalAnimation;
  enabled: boolean;
  disabled?: boolean;
  onClick?: () => void;
  formatAmount: (value: number) => string;
  renderLabel: (formattedAmount: string) => React.ReactNode;
  icon: React.ReactNode;
  className?: string;
}

export const PosAnimatedCobrarButton: React.FC<PosAnimatedCobrarButtonProps> = ({
  amount,
  animation,
  enabled,
  disabled,
  onClick,
  formatAmount,
  renderLabel,
  icon,
  className,
}) => {
  const { displayAmount, pulseState, floatingDeltas } = useAmountAnimation(
    amount,
    animation,
    enabled
  );

  const btnPulseClass = pulseState
    ? pulseState.direction === 'up'
      ? 'pos-cobrar-btn-up'
      : 'pos-cobrar-btn-down'
    : '';

  return (
    <div className="relative overflow-visible">
      {floatingDeltas.map((item) => (
        <span
          key={item.id}
          aria-hidden="true"
          className={`pointer-events-none absolute -top-5 right-2 z-10 whitespace-nowrap font-mono text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded-md shadow-xs pos-total-delta-float ${
            item.delta > 0 ? 'bg-slate-900 text-emerald-300' : 'bg-amber-600 text-white'
          }`}
        >
          {item.delta > 0
            ? `+${formatAmount(item.delta)}`
            : `-${formatAmount(Math.abs(item.delta))}`}
        </span>
      ))}
      <button
        key={pulseState ? `cobrar_${pulseState.tick}` : 'cobrar_init'}
        type="button"
        disabled={disabled}
        onClick={onClick}
        className={`${className ?? ''} ${btnPulseClass}`}
      >
        {icon}
        <span>{renderLabel(formatAmount(displayAmount))}</span>
      </button>
    </div>
  );
};
