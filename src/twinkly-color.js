/**
 * Optional color-balance profiles for Twinkly movie output.
 *
 * Twinkly movie output applies a single 1.5 gamma to every channel by
 * default. Profiles can adjust per-channel midtone exponents and gain; when
 * saturationWeighted is set, corrections apply in proportion to source
 * saturation so neutral greys and whites keep the neutral output.
 */
export const TWINKLY_COLOR_PROFILES = Object.freeze({
  off: {
    label: "Off — Twinkly app colors",
    channelGamma: null,
    channelGain: null,
    saturationWeighted: false,
  },
});

export const DEFAULT_TWINKLY_COLOR_PROFILE = "off";
export const CUSTOM_PROFILE_ID = "custom";
export const CUSTOM_PROFILE_STORAGE_KEY = "hexweave-twinkly-custom-profile";
export const MANUAL_PROFILE_LIMITS = Object.freeze({
  gammaMin: 0.5,
  gammaMax: 3,
  gainMin: 0.1,
  gainMax: 1,
});

export const DEFAULT_MANUAL_PROFILE = Object.freeze({
  format: "hexweave-manual-color-profile",
  version: 1,
  label: "Custom manual",
  channelGamma: Object.freeze([1.5, 1.5, 1.5]),
  channelGain: Object.freeze([1, 1, 1]),
  saturationWeighted: false,
});

function clampNumber(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function sanitizeManualProfile(value) {
  const gamma = Array.isArray(value?.channelGamma) ? value.channelGamma : [];
  const gain = Array.isArray(value?.channelGain) ? value.channelGain : [];
  const channelGamma = [0, 1, 2].map((index) => {
    const number = Number(gamma[index]);
    return clampNumber(
      Number.isFinite(number) ? number : DEFAULT_MANUAL_PROFILE.channelGamma[index],
      MANUAL_PROFILE_LIMITS.gammaMin,
      MANUAL_PROFILE_LIMITS.gammaMax,
    );
  });
  const channelGain = [0, 1, 2].map((index) => {
    const number = Number(gain[index]);
    return clampNumber(
      Number.isFinite(number) ? number : DEFAULT_MANUAL_PROFILE.channelGain[index],
      MANUAL_PROFILE_LIMITS.gainMin,
      MANUAL_PROFILE_LIMITS.gainMax,
    );
  });
  return Object.freeze({
    format: "hexweave-manual-color-profile",
    version: 1,
    label:
      typeof value?.label === "string" && value.label.trim()
        ? value.label.trim().slice(0, 80)
        : DEFAULT_MANUAL_PROFILE.label,
    channelGamma: Object.freeze(channelGamma),
    channelGain: Object.freeze(channelGain),
    saturationWeighted:
      typeof value?.saturationWeighted === "boolean"
        ? value.saturationWeighted
        : DEFAULT_MANUAL_PROFILE.saturationWeighted,
  });
}

export function parseManualProfile(value) {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (
    !parsed ||
    (parsed.format !== undefined && parsed.format !== "hexweave-manual-color-profile") ||
    (parsed.version !== undefined && parsed.version !== 1) ||
    !Array.isArray(parsed.channelGamma) ||
    parsed.channelGamma.length !== 3 ||
    !Array.isArray(parsed.channelGain) ||
    parsed.channelGain.length !== 3 ||
    !parsed.channelGamma.every((item) => Number.isFinite(Number(item))) ||
    !parsed.channelGain.every((item) => Number.isFinite(Number(item)))
  ) {
    return null;
  }
  return sanitizeManualProfile(parsed);
}

export function normalizeTwinklyColorProfile(value, { custom = false } = {}) {
  if (custom && value === CUSTOM_PROFILE_ID) return CUSTOM_PROFILE_ID;
  return typeof value === "string" && Object.hasOwn(TWINKLY_COLOR_PROFILES, value)
    ? value
    : DEFAULT_TWINKLY_COLOR_PROFILE;
}

export function twinklyColorProfile(value) {
  return TWINKLY_COLOR_PROFILES[normalizeTwinklyColorProfile(value)];
}
