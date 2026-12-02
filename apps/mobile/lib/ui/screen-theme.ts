/**
 * Screen palette for the three signed-in surfaces (login, submit, profile).
 *
 * The app's clinicalTokens are light-only; these pairs keep one visual system
 * in both modes. Every colour used by the three screens comes from here (the
 * token block for the mobile design), never an inline literal.
 */
export interface ScreenPalette {
  bg: string;
  sheet: string;
  sheetAlt: string;
  ink: string;
  muted: string;
  quiet: string;
  rule: string;
  ruleStrong: string;
  accent: string;
  accentText: string;
  accentSoft: string;
  onAccent: string;
  danger: string;
  dangerSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  input: string;
  scrim: string;
}

const light: ScreenPalette = {
  bg: '#F2F2F7',
  sheet: '#FFFFFF',
  sheetAlt: '#F7F8FA',
  ink: '#0E1A2A',
  muted: '#4B5768',
  quiet: '#6D6D73',
  rule: 'rgba(14, 26, 42, 0.12)',
  ruleStrong: 'rgba(14, 26, 42, 0.24)',
  accent: '#0066D6',
  accentText: '#0066D6',
  accentSoft: 'rgba(0, 102, 214, 0.08)',
  onAccent: '#FFFFFF',
  danger: '#C20012',
  dangerSoft: 'rgba(194, 0, 18, 0.08)',
  success: '#186B2E',
  successSoft: 'rgba(24, 107, 46, 0.08)',
  warning: '#8F4200',
  warningSoft: 'rgba(143, 66, 0, 0.10)',
  input: '#F7F8FA',
  scrim: 'rgba(8, 12, 20, 0.55)',
};

const dark: ScreenPalette = {
  bg: '#0B0F14',
  sheet: '#151B23',
  sheetAlt: '#1B222C',
  ink: '#F2F5F9',
  muted: '#B4BECB',
  quiet: '#8C97A6',
  rule: 'rgba(255, 255, 255, 0.10)',
  ruleStrong: 'rgba(255, 255, 255, 0.22)',
  accent: '#1F6FD0',
  accentText: '#6FB1FF',
  accentSoft: 'rgba(111, 177, 255, 0.14)',
  onAccent: '#FFFFFF',
  danger: '#FF6B61',
  dangerSoft: 'rgba(255, 107, 97, 0.14)',
  success: '#4CD07D',
  successSoft: 'rgba(76, 208, 125, 0.14)',
  warning: '#FFB340',
  warningSoft: 'rgba(255, 179, 64, 0.14)',
  input: '#10161E',
  scrim: 'rgba(0, 0, 0, 0.62)',
};

export const screenThemes = { light, dark };

export function paletteFor(mode: 'light' | 'dark' | undefined): ScreenPalette {
  return mode === 'dark' ? dark : light;
}
