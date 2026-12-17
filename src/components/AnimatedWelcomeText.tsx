import React, { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_LOGIN_WELCOME_TEXT,
  normalizeLoginWelcomeAnimation,
  sanitizeLoginWelcomeText,
} from '../lib/loginAppearance.ts';
import type { UiLoginWelcomeAnimation } from '../types/erp.ts';

interface AnimatedWelcomeTextProps {
  text?: string;
  animation?: UiLoginWelcomeAnimation;
  variant?: 'light_card' | 'split_panel' | 'dark_card';
  replayKey?: number | string;
  className?: string;
}

export function AnimatedWelcomeText({
  text = DEFAULT_LOGIN_WELCOME_TEXT,
  animation = 'typing',
  variant = 'light_card',
  replayKey = 0,
  className = '',
}: AnimatedWelcomeTextProps) {
  const safeText = useMemo(() => sanitizeLoginWelcomeText(text), [text]);
  const safeAnimation = normalizeLoginWelcomeAnimation(animation);
  const [typedLength, setTypedLength] = useState(() =>
    safeAnimation === 'typing' ? 0 : safeText.length
  );

  useEffect(() => {
    if (safeAnimation !== 'typing') {
      setTypedLength(safeText.length);
      return;
    }

    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      setTypedLength(safeText.length);
      return;
    }

    setTypedLength(0);
    let intervalId: number | null = null;
    const startTimer = window.setTimeout(() => {
      let current = 0;
      intervalId = window.setInterval(() => {
        current += 1;
        setTypedLength(current);
        if (current >= safeText.length && intervalId !== null) {
          window.clearInterval(intervalId);
          intervalId = null;
        }
      }, 36);
    }, 150);

    return () => {
      window.clearTimeout(startTimer);
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
    };
  }, [safeAnimation, safeText, replayKey]);

  const toneClass =
    variant === 'dark_card'
      ? 'text-emerald-200/95'
      : variant === 'split_panel'
        ? 'text-emerald-700'
        : 'text-slate-700 dark:text-slate-200';

  const cursorToneClass =
    variant === 'dark_card'
      ? 'bg-emerald-300'
      : variant === 'split_panel'
        ? 'bg-emerald-600'
        : 'bg-slate-800 dark:bg-emerald-300';

  const containerAlignClass = variant === 'split_panel' ? 'text-left' : 'text-center';

  if (safeAnimation === 'typing') {
    const visibleSlice = safeText.slice(0, typedLength);
    return (
      <p
        key={`typing-${safeText}-${replayKey}`}
        className={`text-sm font-medium leading-snug tracking-tight min-h-[1.35rem] ${containerAlignClass} ${toneClass} ${className}`}
        aria-label={safeText}
      >
        <span>{visibleSlice}</span>
        <span
          aria-hidden="true"
          className={`inline-block w-[2px] h-[1em] align-[-0.14em] ml-0.5 rounded-xs erp-typing-cursor ${cursorToneClass}`}
        />
      </p>
    );
  }

  if (safeAnimation === 'word_reveal') {
    const words = safeText.split(' ');
    return (
      <p
        key={`words-${safeText}-${replayKey}`}
        className={`text-sm font-medium leading-snug tracking-tight ${containerAlignClass} ${toneClass} ${className}`}
      >
        {words.map((word, index) => (
          <React.Fragment key={`${word}-${index}`}>
            <span
              className="inline-block erp-welcome-word-in"
              style={{ animationDelay: `${index * 85}ms` }}
            >
              {word}
            </span>
            {index < words.length - 1 ? ' ' : ''}
          </React.Fragment>
        ))}
      </p>
    );
  }

  if (safeAnimation === 'glow_slide') {
    return (
      <p
        key={`glow-${safeText}-${replayKey}`}
        className={`text-sm font-medium leading-snug tracking-tight erp-welcome-glow-slide ${containerAlignClass} ${
          variant === 'dark_card'
            ? 'erp-welcome-glow-dark'
            : variant === 'split_panel'
              ? 'erp-welcome-glow-emerald'
              : 'erp-welcome-glow-light'
        } ${className}`}
      >
        {safeText}
      </p>
    );
  }

  return (
    <p
      key={`fadeup-${safeText}-${replayKey}`}
      className={`text-sm font-medium leading-snug tracking-tight erp-welcome-fade-up ${containerAlignClass} ${toneClass} ${className}`}
    >
      {safeText}
    </p>
  );
}
