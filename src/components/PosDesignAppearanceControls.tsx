import React, { useEffect, useRef } from 'react';
import {
  Check,
  Contrast,
  CreditCard,
  Eye,
  EyeOff,
  Gauge,
  Layers,
  Monitor,
  MousePointerClick,
  Package,
  Palette,
  Sparkles,
  Star,
  Wand2,
  Waves,
  Zap,
} from 'lucide-react';
import {
  applyPosDesignCssVars,
  DEFAULT_POS_DEVICE_DESIGN,
  normalizePosHexColor,
  POS_BORDER_COLOR_PRESETS,
  POS_COBRAR_GRADIENT_PRESETS,
  POS_THEME_PRESETS,
  POS_WAVE_COLOR_PRESETS,
  resolvePosBorderHex,
  resolvePosCobrarTextColor,
  type PosBorderColorMode,
  type PosBorderWidthMode,
  type PosCardShadowMode,
  type PosCobrarIdleAnimation,
  type PosDesignPreset,
  type PosDeviceDesignConfig,
  type PosHoverColorMode,
  type PosMicaBlurStrength,
} from '../lib/posLocalPrefs.ts';

interface PosDesignAppearanceControlsProps {
  design: PosDeviceDesignConfig;
  onChange: (next: PosDeviceDesignConfig) => void;
  globalAccentHex: string;
  disabled?: boolean;
  showPreview?: boolean;
}

const SWATCH_CLASS_BY_HEX: Record<string, string> = {
  '#10b981': 'bg-[#10b981]',
  '#2563eb': 'bg-[#2563eb]',
  '#4f46e5': 'bg-[#4f46e5]',
  '#0ea5e9': 'bg-[#0ea5e9]',
  '#8b5cf6': 'bg-[#8b5cf6]',
  '#e11d48': 'bg-[#e11d48]',
  '#d97706': 'bg-[#d97706]',
  '#334155': 'bg-[#334155]',
};

const COBRAR_GRADIENT_CLASS_BY_ID: Record<string, string> = {
  aurora: 'bg-gradient-to-r from-[#06b6d4] via-[#3b82f6] to-[#9333ea]',
  emerald: 'bg-gradient-to-r from-[#10b981] via-[#06b6d4] to-[#2563eb]',
  sunset: 'bg-gradient-to-r from-[#f59e0b] via-[#f97316] to-[#e11d48]',
  berry: 'bg-gradient-to-r from-[#6366f1] via-[#a855f7] to-[#ec4899]',
  electric: 'bg-gradient-to-r from-[#0ea5e9] via-[#2563eb] to-[#4f46e5]',
};

const WAVE_PRESET_CLASS_BY_ID: Record<string, string> = {
  aurora: 'bg-gradient-to-r from-[#60a5fa] via-[#a78bfa] to-[#38bdf8]',
  mint: 'bg-gradient-to-r from-[#34d399] via-[#38bdf8] to-[#818cf8]',
  rose: 'bg-gradient-to-r from-[#f472b6] via-[#c084fc] to-[#60a5fa]',
  amber: 'bg-gradient-to-r from-[#fbbf24] via-[#fb7185] to-[#a78bfa]',
};

const THEME_PALETTE_CLASS_BY_ID: Record<string, string> = {
  aurora: 'bg-gradient-to-r from-[#06b6d4] via-[#3b82f6] to-[#9333ea]',
  zafiro: 'bg-gradient-to-r from-[#0ea5e9] via-[#2563eb] to-[#4f46e5]',
  esmeralda: 'bg-gradient-to-r from-[#10b981] via-[#06b6d4] to-[#2563eb]',
  grafito: 'bg-gradient-to-r from-[#334155] via-[#475569] to-[#0f172a]',
};

export function PosDesignAppearanceControls({
  design,
  onChange,
  globalAccentHex,
  disabled = false,
  showPreview = true,
}: PosDesignAppearanceControlsProps) {
  const previewRef = useRef<HTMLDivElement | null>(null);
  const borderSwatchRef = useRef<HTMLSpanElement | null>(null);
  const hoverSwatchRef = useRef<HTMLSpanElement | null>(null);
  const effectiveBorderHex = resolvePosBorderHex(design, globalAccentHex);
  const effectiveHoverHex =
    design.hoverColorMode === 'custom'
      ? normalizePosHexColor(design.customHoverHex, DEFAULT_POS_DEVICE_DESIGN.customHoverHex)
      : effectiveBorderHex;

  useEffect(() => {
    applyPosDesignCssVars(previewRef.current, design, globalAccentHex);
    if (borderSwatchRef.current) {
      borderSwatchRef.current.style.setProperty('--pos-border-hex', effectiveBorderHex);
    }
    if (hoverSwatchRef.current) {
      hoverSwatchRef.current.style.setProperty('--pos-border-hex', effectiveHoverHex);
    }
  }, [design, globalAccentHex, effectiveBorderHex, effectiveHoverHex]);

  const update = <K extends keyof PosDeviceDesignConfig>(
    key: K,
    value: PosDeviceDesignConfig[K]
  ) => {
    if (disabled) return;
    onChange({ ...design, [key]: value });
  };

  const presetOptions: {
    id: PosDesignPreset;
    label: string;
    badge: string;
    description: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'classic',
      label: 'Clásico actual',
      badge: 'Original',
      description: 'Interfaz sólida original del Punto de Venta, sin cambios visuales.',
      icon: <Monitor className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'aurora_cristal',
      label: 'Aurora Cristal',
      badge: 'Nuevo',
      description:
        'Fondo con ondas azul-violeta, paneles translúcidos, cápsulas, tarjetas con borde personalizable, Ticket y modal Cobrar unificados en claro y oscuro.',
      icon: <Sparkles className="w-4 h-4 shrink-0" />,
    },
  ];

  const isAurora = design.designPreset === 'aurora_cristal';

  return (
    <div className="space-y-5">
      {/* Presets de diseño */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <p className="text-xs font-semibold text-slate-900">
            Estilo visual del Punto de Venta
          </p>
          <span className="text-[11px] text-slate-500">
            Solo Administrador · Al guardar se aplica a todos los cajeros y equipos
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {presetOptions.map((opt) => {
            const active = design.designPreset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={disabled}
                onClick={() => update('designPreset', opt.id)}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                    : 'bg-white text-slate-800 border-slate-200 hover:border-slate-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-xs">
                    {opt.icon}
                    <span>{opt.label}</span>
                  </div>
                  <span
                    className={`text-[10px] font-medium px-2 py-0.5 rounded border ${
                      active
                        ? 'border-white/30 bg-white/10 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    {opt.badge}
                  </span>
                </div>
                <p
                  className={`text-[11px] mt-1.5 leading-snug ${
                    active ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {opt.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Paletas rápidas de un clic */}
      <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <Wand2 className="w-3.5 h-3.5 text-slate-600" />
            <span>Paletas rápidas predefinidas</span>
          </div>
          <span className="text-[10.5px] text-slate-500">
            Un clic aplica borde, hover, ondas y botón Cobrar
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {POS_THEME_PRESETS.map((palette) => {
            const isSelected =
              isAurora &&
              design.borderColorMode === 'custom' &&
              normalizePosHexColor(design.customBorderHex, '') === palette.customBorderHex &&
              normalizePosHexColor(design.cobrarGradientStart, '') === palette.cobrarGradientStart &&
              normalizePosHexColor(design.cobrarGradientEnd, '') === palette.cobrarGradientEnd;
            return (
              <button
                key={palette.id}
                type="button"
                disabled={disabled}
                onClick={() => {
                  if (disabled) return;
                  onChange({
                    ...design,
                    designPreset: 'aurora_cristal',
                    borderColorMode: 'custom',
                    customBorderHex: palette.customBorderHex,
                    hoverColorMode: 'custom',
                    customHoverHex: palette.customHoverHex,
                    waveColor1: palette.waveColor1,
                    waveColor2: palette.waveColor2,
                    waveColor3: palette.waveColor3,
                    cobrarGradientStart: palette.cobrarGradientStart,
                    cobrarGradientMid: palette.cobrarGradientMid,
                    cobrarGradientEnd: palette.cobrarGradientEnd,
                  });
                }}
                className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                  isSelected
                    ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                    : 'bg-white text-slate-800 border-slate-200 hover:border-slate-400'
                }`}
              >
                <div
                  className={`h-2.5 w-full rounded-full mb-2 border border-white/50 ${
                    THEME_PALETTE_CLASS_BY_ID[palette.id] || 'bg-indigo-500'
                  }`}
                />
                <p className="text-xs font-semibold leading-tight">{palette.label}</p>
                <p
                  className={`text-[10px] mt-0.5 leading-tight ${
                    isSelected ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {palette.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Personalización de borde y blur */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Color de borde propio */}
        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Palette className="w-3.5 h-3.5 text-slate-600" />
              <span>Color de borde del POS</span>
            </div>
            <span
              ref={borderSwatchRef}
              className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-600"
            >
              <span className="w-3.5 h-3.5 rounded-full border border-slate-300 pos-border-swatch-active" />
              {effectiveBorderHex.toUpperCase()}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            {(
              [
                { id: 'custom', label: 'Color propio' },
                { id: 'accent', label: 'Usar acento global' },
              ] as { id: PosBorderColorMode; label: string }[]
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                disabled={disabled}
                onClick={() => update('borderColorMode', mode.id)}
                className={`py-2 px-2.5 rounded-lg border font-medium cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                  design.borderColorMode === mode.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {design.borderColorMode === 'custom' && (
            <div className="space-y-2.5 pt-1">
              <div className="flex flex-wrap gap-2">
                {POS_BORDER_COLOR_PRESETS.map((swatch) => {
                  const selected =
                    normalizePosHexColor(design.customBorderHex, '#6366f1') ===
                    swatch.hex.toLowerCase();
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      disabled={disabled}
                      title={swatch.label}
                      aria-label={`Color de borde ${swatch.label}`}
                      onClick={() => update('customBorderHex', swatch.hex)}
                      className={`w-7 h-7 rounded-full border-2 inline-flex items-center justify-center cursor-pointer transition-transform hover:scale-110 disabled:opacity-60 disabled:cursor-not-allowed ${
                        SWATCH_CLASS_BY_HEX[swatch.hex] || 'bg-indigo-500'
                      } ${selected ? 'border-slate-900 ring-2 ring-slate-900/20' : 'border-white shadow-sm'}`}
                    >
                      {selected && <Check className="w-3.5 h-3.5 text-white drop-shadow" />}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <label className="text-[11px] font-medium text-slate-600 shrink-0">
                  Selector libre:
                </label>
                <input
                  type="color"
                  disabled={disabled}
                  value={normalizePosHexColor(design.customBorderHex, '#6366f1')}
                  onChange={(e) => update('customBorderHex', e.target.value.toLowerCase())}
                  className="h-8 w-12 p-0.5 rounded border border-slate-300 bg-white cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                />
                <input
                  type="text"
                  maxLength={7}
                  disabled={disabled}
                  value={design.customBorderHex}
                  onChange={(e) => {
                    const val = e.target.value.trim();
                    if (/^#[0-9a-fA-F]{0,6}$/.test(val)) {
                      update('customBorderHex', val.toLowerCase());
                    }
                  }}
                  onBlur={() =>
                    update(
                      'customBorderHex',
                      normalizePosHexColor(design.customBorderHex, '#6366f1')
                    )
                  }
                  placeholder="#6366f1"
                  className="w-24 px-2 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-800 disabled:opacity-60"
                />
              </div>
            </div>
          )}
        </div>

        {/* Intensidad de borde y blur */}
        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div>
            <p className="text-xs font-semibold text-slate-900 mb-1.5">
              Grosor e intensidad del borde
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {(
                [
                  { id: 'thin', label: 'Sutil (1.5px)' },
                  { id: 'highlight', label: 'Resaltado (2px)' },
                ] as { id: PosBorderWidthMode; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled || !isAurora}
                  onClick={() => update('borderWidthMode', opt.id)}
                  className={`py-2 px-2.5 rounded-lg border font-medium cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                    design.borderWidthMode === opt.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-900 mb-1.5">
              Efecto cristal (blur en paneles fijos y modales)
            </p>
            <div className="grid grid-cols-3 gap-1.5 text-xs">
              {(
                [
                  { id: 'subtle', label: 'Suave' },
                  { id: 'medium', label: 'Intenso' },
                  { id: 'off', label: 'Sin blur' },
                ] as { id: PosMicaBlurStrength; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled || !isAurora}
                  onClick={() => update('micaBlurStrength', opt.id)}
                  className={`py-2 px-2 rounded-lg border font-medium cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                    design.micaBlurStrength === opt.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-[10.5px] text-slate-500 mt-1.5">
              {isAurora
                ? 'Las tarjetas de productos no usan blur para mantener el scroll instantáneo incluso en equipos básicos.'
                : 'Activa Aurora Cristal para ver el fondo con ondas, bordes coloreables, Ticket y modales translúcidos.'}
            </p>
          </div>
        </div>
      </div>

      {/* Hover / resalte separado del borde y sombras (rendimiento) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Color de hover / resalte */}
        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <MousePointerClick className="w-3.5 h-3.5 text-slate-600" />
              <span>Color al pasar el cursor (hover)</span>
            </div>
            {design.hoverColorMode !== 'off' && (
              <span
                ref={hoverSwatchRef}
                className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-600"
              >
                <span className="w-3.5 h-3.5 rounded-full border border-slate-300 pos-border-swatch-active" />
                {effectiveHoverHex.toUpperCase()}
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-xs">
            {(
              [
                { id: 'custom', label: 'Color propio' },
                { id: 'border', label: 'Igual al borde' },
                { id: 'off', label: 'Sin color' },
              ] as { id: PosHoverColorMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={disabled || !isAurora}
                onClick={() => update('hoverColorMode', opt.id)}
                className={`py-2 px-2 rounded-lg border font-medium cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                  design.hoverColorMode === opt.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {design.hoverColorMode === 'custom' && (
            <div className="space-y-2.5 pt-0.5">
              <div className="flex flex-wrap gap-2">
                {POS_BORDER_COLOR_PRESETS.map((swatch) => {
                  const selected =
                    normalizePosHexColor(
                      design.customHoverHex,
                      DEFAULT_POS_DEVICE_DESIGN.customHoverHex
                    ) === swatch.hex.toLowerCase();
                  return (
                    <button
                      key={`hover_${swatch.hex}`}
                      type="button"
                      disabled={disabled || !isAurora}
                      title={swatch.label}
                      aria-label={`Color hover ${swatch.label}`}
                      onClick={() => update('customHoverHex', swatch.hex)}
                      className={`w-6 h-6 rounded-full border-2 inline-flex items-center justify-center cursor-pointer transition-transform hover:scale-110 disabled:opacity-45 disabled:cursor-not-allowed ${
                        SWATCH_CLASS_BY_HEX[swatch.hex] || 'bg-sky-500'
                      } ${selected ? 'border-slate-900 ring-2 ring-slate-900/20' : 'border-white shadow-sm'}`}
                    >
                      {selected && <Check className="w-3 h-3 text-white drop-shadow" />}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <label className="text-[11px] font-medium text-slate-600 shrink-0">
                  Selector libre:
                </label>
                <input
                  type="color"
                  disabled={disabled || !isAurora}
                  value={normalizePosHexColor(
                    design.customHoverHex,
                    DEFAULT_POS_DEVICE_DESIGN.customHoverHex
                  )}
                  onChange={(e) => update('customHoverHex', e.target.value.toLowerCase())}
                  className="h-7 w-11 p-0.5 rounded border border-slate-300 bg-white cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                />
                <input
                  type="text"
                  maxLength={7}
                  disabled={disabled || !isAurora}
                  value={design.customHoverHex}
                  onChange={(e) => {
                    const val = e.target.value.trim();
                    if (/^#[0-9a-fA-F]{0,6}$/.test(val)) {
                      update('customHoverHex', val.toLowerCase());
                    }
                  }}
                  onBlur={() =>
                    update(
                      'customHoverHex',
                      normalizePosHexColor(
                        design.customHoverHex,
                        DEFAULT_POS_DEVICE_DESIGN.customHoverHex
                      )
                    )
                  }
                  placeholder="#38bdf8"
                  className="w-24 px-2 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-800 disabled:opacity-45"
                />
              </div>
            </div>
          )}
        </div>

        {/* Sombras y rendimiento */}
        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <Gauge className="w-3.5 h-3.5 text-slate-600" />
            <span>Sombras en tarjetas y paneles</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            {(
              [
                { id: 'soft', label: 'Suaves (con relieve)' },
                { id: 'none', label: 'Sin sombras (más rápido)' },
              ] as { id: PosCardShadowMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={disabled || !isAurora}
                onClick={() => update('cardShadowMode', opt.id)}
                className={`py-2 px-2.5 rounded-lg border font-medium cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                  design.cardShadowMode === opt.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="text-[10.5px] text-slate-500 leading-snug">
            Las animaciones al pasar el cursor ya no animan sombras difusas (solo borde y movimiento
            en GPU), eliminando el lag. Si usas una PC muy básica, elige «Sin sombras».
          </p>
        </div>
      </div>

      {/* Gradiente del botón Cobrar (reutilizado en la barra de scroll del Ticket) y Ondas del fondo */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Gradiente Cobrar + Scrollbar */}
        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <CreditCard className="w-3.5 h-3.5 text-slate-600" />
            <span>Gradiente del botón Cobrar y barra del Ticket</span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {POS_COBRAR_GRADIENT_PRESETS.map((preset) => {
              const selected =
                normalizePosHexColor(design.cobrarGradientStart, '') === preset.start &&
                normalizePosHexColor(design.cobrarGradientMid, '') === preset.mid &&
                normalizePosHexColor(design.cobrarGradientEnd, '') === preset.end;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled || !isAurora}
                  onClick={() => {
                    if (disabled || !isAurora) return;
                    onChange({
                      ...design,
                      cobrarGradientStart: preset.start,
                      cobrarGradientMid: preset.mid,
                      cobrarGradientEnd: preset.end,
                    });
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-all disabled:opacity-45 disabled:cursor-not-allowed ${
                    selected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  <span
                    className={`w-5 h-3 rounded-full shrink-0 border border-white/60 ${
                      COBRAR_GRADIENT_CLASS_BY_ID[preset.id] || 'bg-indigo-500'
                    }`}
                  />
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-2 pt-0.5">
            {(
              [
                { key: 'cobrarGradientStart', label: 'Inicio' },
                { key: 'cobrarGradientMid', label: 'Centro' },
                { key: 'cobrarGradientEnd', label: 'Final' },
              ] as const
            ).map((stop) => (
              <label key={stop.key} className="space-y-1 text-[10.5px] font-medium text-slate-600">
                <span className="block">{stop.label}</span>
                <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg p-1">
                  <input
                    type="color"
                    disabled={disabled || !isAurora}
                    value={normalizePosHexColor(
                      design[stop.key],
                      DEFAULT_POS_DEVICE_DESIGN[stop.key]
                    )}
                    onChange={(e) => update(stop.key, e.target.value.toLowerCase())}
                    className="h-6 w-8 p-0 border-0 bg-transparent cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                  />
                  <span className="font-mono text-[10px] text-slate-700 truncate">
                    {design[stop.key].toUpperCase()}
                  </span>
                </div>
              </label>
            ))}
          </div>

          <p className="text-[10.5px] text-slate-500">
            Se aplica al botón principal Cobrar, al confirmar cobro y a la barra vertical de la
            lista de productos del Ticket. El recuadro «Total a cobrar» conserva su estilo clásico.
          </p>
        </div>

        {/* Ondas del fondo */}
        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Waves className="w-3.5 h-3.5 text-slate-600" />
              <span>Ondas decorativas del fondo</span>
            </div>
            <button
              type="button"
              disabled={disabled || !isAurora}
              onClick={() => update('showWaves', !design.showWaves)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                design.showWaves
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {design.showWaves ? (
                <>
                  <Eye className="w-3.5 h-3.5" />
                  Visibles
                </>
              ) : (
                <>
                  <EyeOff className="w-3.5 h-3.5" />
                  Ocultas
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {POS_WAVE_COLOR_PRESETS.map((preset) => {
              const selected =
                normalizePosHexColor(design.waveColor1, '') === preset.c1 &&
                normalizePosHexColor(design.waveColor2, '') === preset.c2 &&
                normalizePosHexColor(design.waveColor3, '') === preset.c3;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled || !isAurora || !design.showWaves}
                  onClick={() => {
                    if (disabled || !isAurora || !design.showWaves) return;
                    onChange({
                      ...design,
                      waveColor1: preset.c1,
                      waveColor2: preset.c2,
                      waveColor3: preset.c3,
                    });
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-all disabled:opacity-45 disabled:cursor-not-allowed ${
                    selected && design.showWaves
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  <span
                    className={`w-5 h-3 rounded-full shrink-0 border border-white/60 ${
                      WAVE_PRESET_CLASS_BY_ID[preset.id] || 'bg-sky-400'
                    }`}
                  />
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-2 pt-0.5">
            {(
              [
                { key: 'waveColor1', label: 'Onda 1' },
                { key: 'waveColor2', label: 'Onda 2' },
                { key: 'waveColor3', label: 'Onda 3' },
              ] as const
            ).map((wave) => (
              <label key={wave.key} className="space-y-1 text-[10.5px] font-medium text-slate-600">
                <span className="block">{wave.label}</span>
                <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg p-1">
                  <input
                    type="color"
                    disabled={disabled || !isAurora || !design.showWaves}
                    value={normalizePosHexColor(
                      design[wave.key],
                      DEFAULT_POS_DEVICE_DESIGN[wave.key]
                    )}
                    onChange={(e) => update(wave.key, e.target.value.toLowerCase())}
                    className="h-6 w-8 p-0 border-0 bg-transparent cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                  />
                  <span className="font-mono text-[10px] text-slate-700 truncate">
                    {design[wave.key].toUpperCase()}
                  </span>
                </div>
              </label>
            ))}
          </div>

          <p className="text-[10.5px] text-slate-500">
            Oculta las ondas para un fondo limpio y degradado, o ajusta los 3 tonos para combinar
            con la marca de tu tienda.
          </p>
        </div>
      </div>

      {/* Animación del botón Cobrar, Transiciones, Contraste y Modo Ligero */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Animación Cobrar cuando hay productos */}
        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Sparkles className="w-3.5 h-3.5 text-slate-600" />
              <span>Animación del botón Cobrar (con productos)</span>
            </div>
            {design.lightweightMode && isAurora && (
              <span className="text-[10px] font-medium text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                Pausada en Modo ligero
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-xs">
            {(
              [
                { id: 'none', label: 'Ninguna' },
                { id: 'pulse', label: 'Pulso suave' },
                { id: 'shimmer', label: 'Brillo deslizante' },
              ] as { id: PosCobrarIdleAnimation; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={disabled || !isAurora}
                onClick={() => update('cobrarIdleAnimation', opt.id)}
                className={`py-2 px-2 rounded-lg border font-medium cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                  design.cobrarIdleAnimation === opt.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="text-[10.5px] text-slate-500 leading-snug">
            Se activa únicamente cuando el ticket tiene al menos un producto y la caja está lista
            para cobrar. Usa animaciones suaves en GPU (mira la vista previa abajo).
          </p>
          <p className="text-[10.5px] text-slate-500">
            Color de texto calculado en Cobrar:{' '}
            <span className="font-mono font-semibold text-slate-800">
              {design.contrastPolish
                ? resolvePosCobrarTextColor(
                    design.cobrarGradientStart,
                    design.cobrarGradientMid,
                    design.cobrarGradientEnd
                  ) === '#0f172a'
                  ? 'Oscuro automático (alto contraste)'
                  : 'Blanco automático (alto contraste)'
                : 'Blanco fijo'}
            </span>
          </p>
        </div>

        {/* Experiencia, Contraste y Modo ligero */}
        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <Layers className="w-3.5 h-3.5 text-slate-600" />
            <span>Experiencia, contraste y rendimiento</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              disabled={disabled || !isAurora}
              onClick={() => update('modalEntranceAnim', !design.modalEntranceAnim)}
              className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                design.modalEntranceAnim
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 font-semibold text-[11px]">
                <span>Entrada suave de modales</span>
                <span className="text-[10px] font-mono opacity-80">
                  {design.modalEntranceAnim ? 'ON' : 'OFF'}
                </span>
              </div>
              <p
                className={`text-[10px] mt-0.5 leading-snug ${
                  design.modalEntranceAnim ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Zoom y aparición ligera al abrir Cobrar o Cuadre.
              </p>
            </button>

            <button
              type="button"
              disabled={disabled || !isAurora}
              onClick={() => update('itemAddedFeedback', !design.itemAddedFeedback)}
              className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                design.itemAddedFeedback
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 font-semibold text-[11px]">
                <span>Destello al agregar</span>
                <span className="text-[10px] font-mono opacity-80">
                  {design.itemAddedFeedback ? 'ON' : 'OFF'}
                </span>
              </div>
              <p
                className={`text-[10px] mt-0.5 leading-snug ${
                  design.itemAddedFeedback ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Flash en el borde de la tarjeta y rebote en total.
              </p>
            </button>

            <button
              type="button"
              disabled={disabled || !isAurora}
              onClick={() => update('contrastPolish', !design.contrastPolish)}
              className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                design.contrastPolish
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 font-semibold text-[11px]">
                <span className="inline-flex items-center gap-1">
                  <Contrast className="w-3 h-3" />
                  Pulido de contraste
                </span>
                <span className="text-[10px] font-mono opacity-80">
                  {design.contrastPolish ? 'ON' : 'OFF'}
                </span>
              </div>
              <p
                className={`text-[10px] mt-0.5 leading-snug ${
                  design.contrastPolish ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Auto-ajusta texto en Cobrar y textos en oscuro.
              </p>
            </button>

            <button
              type="button"
              disabled={disabled || !isAurora}
              onClick={() => update('lightweightMode', !design.lightweightMode)}
              className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                design.lightweightMode
                  ? 'bg-amber-600 text-white border-amber-700'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 font-semibold text-[11px]">
                <span className="inline-flex items-center gap-1">
                  <Zap className="w-3 h-3" />
                  Modo ligero (PC básica)
                </span>
                <span className="text-[10px] font-mono opacity-80">
                  {design.lightweightMode ? 'ON' : 'OFF'}
                </span>
              </div>
              <p
                className={`text-[10px] mt-0.5 leading-snug ${
                  design.lightweightMode ? 'text-amber-50' : 'text-slate-500'
                }`}
              >
                Desactiva blur, sombras y animaciones continuas.
              </p>
            </button>
          </div>
        </div>
      </div>

      {/* Vista previa en vivo del estilo elegido */}
      {showPreview && (
        <div
          ref={previewRef}
          className="pos-mica-preview-stage rounded-2xl border border-slate-200 overflow-hidden transition-all"
        >
          {/* Mini cabecera */}
          <div className="pos-mica-header px-4 py-2 border-b border-slate-200 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-900">
              Vista previa · {isAurora ? 'Aurora Cristal' : 'Clásico actual'}
            </span>
            <span className="text-[10px] font-mono text-slate-500">
              Borde {effectiveBorderHex.toUpperCase()}
              {isAurora && design.hoverColorMode !== 'off'
                ? ` · Hover ${effectiveHoverHex.toUpperCase()}`
                : ''}
            </span>
          </div>

          <div className="p-3.5 grid grid-cols-12 gap-3 items-start">
            <div className="col-span-8 space-y-2.5">
              {/* Mini cápsulas */}
              <div className="pos-aurora-cat-tabs flex items-center gap-1.5 overflow-hidden">
                <span className="inline-flex">
                  <button
                    type="button"
                    data-active="true"
                    tabIndex={-1}
                    className="px-2.5 py-1 text-[10px] rounded-md bg-slate-900 text-white border border-slate-900 pointer-events-none"
                  >
                    Todos
                  </button>
                </span>
                <span className="inline-flex">
                  <button
                    type="button"
                    data-tab-tone="fav"
                    tabIndex={-1}
                    className="px-2.5 py-1 text-[10px] rounded-md bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-1 pointer-events-none"
                  >
                    <Star className="w-2.5 h-2.5 text-amber-500 fill-amber-400" />
                    Favoritos
                  </button>
                </span>
                <span className="inline-flex">
                  <button
                    type="button"
                    data-tab-tone="other"
                    tabIndex={-1}
                    className="px-2.5 py-1 text-[10px] rounded-md bg-slate-100 text-slate-700 border border-slate-200 pointer-events-none"
                  >
                    Otros
                  </button>
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {[
                  { name: 'Ácido Bórico', price: 'S/ 1.50', stock: '2', inCart: false },
                  { name: 'Acond. Romero', price: 'S/ 12.00', stock: '23', inCart: true },
                  { name: 'Adorno Grande', price: 'S/ 29.00', stock: '5', inCart: false },
                ].map((prod) => (
                  <div
                    key={prod.name}
                    data-in-cart={prod.inCart ? 'true' : undefined}
                    className="pos-mica-card bg-white border border-slate-200 rounded-xl p-2 flex flex-col items-center text-center gap-1.5 cursor-pointer"
                  >
                    <div className="pos-aurora-thumb-placeholder w-full h-11 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400">
                      <Package className="w-5 h-5 stroke-[1.6]" />
                    </div>
                    <p className="text-[10px] font-bold text-slate-800 line-clamp-1 uppercase">
                      {prod.name}
                    </p>
                    <p className="pos-aurora-price text-[11px] font-mono font-bold text-indigo-700">
                      {prod.price}
                    </p>
                    <div className="w-full grid grid-cols-2 gap-1 text-[9px] font-mono">
                      <span className="pos-aurora-stock-pill py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600">
                        {prod.stock}
                      </span>
                      <span className="pos-aurora-unit-pill py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600">
                        UND
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="col-span-4 pos-mica-surface bg-white border border-slate-200 rounded-xl p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span className="font-semibold text-slate-800">Ticket de Venta</span>
                <span className="font-mono text-rose-500 font-semibold">Vaciar</span>
              </div>
              <div className="pos-aurora-doc-tabs grid grid-cols-3 gap-1 text-[9px]">
                <button
                  type="button"
                  data-active="true"
                  tabIndex={-1}
                  className="py-0.5 rounded border bg-slate-900 text-white border-slate-900 pointer-events-none"
                >
                  Boleta
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  className="py-0.5 rounded border bg-slate-50 text-slate-600 border-slate-200 pointer-events-none"
                >
                  Factura
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  className="py-0.5 rounded border bg-slate-50 text-slate-600 border-slate-200 pointer-events-none"
                >
                  Ticket
                </button>
              </div>
              <div className="pos-aurora-ticket-scroll max-h-14 overflow-y-auto pr-1 space-y-1 text-[9px] text-slate-600">
                <div className="flex justify-between">
                  <span className="truncate">Acond. Romero × 1</span>
                  <span className="font-mono">12.00</span>
                </div>
                <div className="flex justify-between">
                  <span className="truncate">Ácido Bórico × 2</span>
                  <span className="font-mono">3.00</span>
                </div>
                <div className="flex justify-between">
                  <span className="truncate">Adorno Grande × 1</span>
                  <span className="font-mono">29.00</span>
                </div>
                <div className="flex justify-between">
                  <span className="truncate">Jabón Glicerina × 1</span>
                  <span className="font-mono">6.00</span>
                </div>
              </div>
              <div className="px-2 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 flex items-center justify-between text-[10px] font-bold">
                <span className="uppercase text-emerald-950">Total</span>
                <span className="font-mono text-emerald-700">S/ 50.00</span>
              </div>
              <div className="pos-aurora-cobrar-btn w-full py-1.5 rounded-lg bg-emerald-600 text-white text-[10px] font-semibold inline-flex items-center justify-center gap-1">
                <CreditCard className="w-3 h-3" />
                Cobrar S/ 50.00
              </div>
            </div>
          </div>
        </div>
      )}

      <p className="text-[11px] text-slate-500">
        Pulsa «Guardar diseño para todos» para sincronizar estos cambios en tiempo real con todos
        los cajeros, computadoras y sedes. Solo ocupa un campo pequeño en la configuración global
        existente (sin lecturas adicionales).
      </p>
    </div>
  );
}
