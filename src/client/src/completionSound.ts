export type CompletionSoundScope = "all" | "background" | "background-tab";
export type CompletionSoundPreset = "chime" | "ding" | "soft";
export type CompletionSoundKind = "completion" | "attention";

export interface CompletionSoundSettings {
  readonly enabled: boolean;
  readonly scope: CompletionSoundScope;
  readonly notifyOnAttention: boolean;
  readonly preset: CompletionSoundPreset;
  readonly volume: number;
}

export interface CompletionSoundEvent {
  readonly machineId: string;
  readonly sessionId: string;
  readonly completionOrder?: number;
  readonly isCurrentSession: boolean;
}

export interface AttentionSoundEvent {
  readonly sessionId: string;
  readonly isCurrentSession?: boolean;
}

export const COMPLETION_SOUND_STORAGE_KEY = "pi-web.completion-sound.v1";

export const DEFAULT_COMPLETION_SOUND_SETTINGS: CompletionSoundSettings = Object.freeze({
  enabled: true,
  scope: "all",
  notifyOnAttention: true,
  preset: "chime",
  volume: 0.5,
});

const MIN_VOLUME = 0.1;
const MAX_VOLUME = 1;
const DEDUP_WINDOW_MS = 1500;

type SettingsListener = (settings: CompletionSoundSettings) => void;

interface ToneStep {
  readonly frequency: number;
  readonly startOffsetSec: number;
  readonly durationSec: number;
  readonly gainScale: number;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CompletionSoundDependencies {
  readonly storage?: StorageLike | undefined;
  readonly now?: () => number;
  readonly isDocumentHidden?: () => boolean;
  readonly playTone?: (kind: CompletionSoundKind, preset: CompletionSoundPreset, volume: number) => void;
}

const COMPLETION_TONES: Record<CompletionSoundPreset, readonly ToneStep[]> = {
  chime: [
    { frequency: 1046.5, startOffsetSec: 0, durationSec: 0.14, gainScale: 0.85 },
    { frequency: 1318.5, startOffsetSec: 0.09, durationSec: 0.22, gainScale: 1 },
  ],
  ding: [
    { frequency: 880, startOffsetSec: 0, durationSec: 0.26, gainScale: 1 },
  ],
  soft: [
    { frequency: 392, startOffsetSec: 0, durationSec: 0.16, gainScale: 0.8 },
    { frequency: 493.88, startOffsetSec: 0.1, durationSec: 0.22, gainScale: 0.9 },
  ],
};

const ATTENTION_TONES: Record<CompletionSoundPreset, readonly ToneStep[]> = {
  chime: [
    { frequency: 659.25, startOffsetSec: 0, durationSec: 0.11, gainScale: 0.85 },
    { frequency: 783.99, startOffsetSec: 0.1, durationSec: 0.11, gainScale: 0.9 },
    { frequency: 987.77, startOffsetSec: 0.2, durationSec: 0.18, gainScale: 1 },
  ],
  ding: [
    { frequency: 740, startOffsetSec: 0, durationSec: 0.12, gainScale: 0.85 },
    { frequency: 987.77, startOffsetSec: 0.14, durationSec: 0.18, gainScale: 1 },
  ],
  soft: [
    { frequency: 329.63, startOffsetSec: 0, durationSec: 0.14, gainScale: 0.8 },
    { frequency: 440, startOffsetSec: 0.12, durationSec: 0.2, gainScale: 0.9 },
  ],
};

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_COMPLETION_SOUND_SETTINGS.volume;
  const clamped = Math.min(MAX_VOLUME, Math.max(MIN_VOLUME, value));
  return Math.round(clamped * 100) / 100;
}

function isScope(value: unknown): value is CompletionSoundScope {
  return value === "all" || value === "background" || value === "background-tab";
}

function isPreset(value: unknown): value is CompletionSoundPreset {
  return value === "chime" || value === "ding" || value === "soft";
}

export function normalizeCompletionSoundSettings(value: unknown): CompletionSoundSettings {
  if (typeof value !== "object" || value === null) return DEFAULT_COMPLETION_SOUND_SETTINGS;
  const record = value as Record<string, unknown>;
  return Object.freeze({
    enabled: typeof record["enabled"] === "boolean" ? record["enabled"] : DEFAULT_COMPLETION_SOUND_SETTINGS.enabled,
    scope: isScope(record["scope"]) ? record["scope"] : DEFAULT_COMPLETION_SOUND_SETTINGS.scope,
    notifyOnAttention: typeof record["notifyOnAttention"] === "boolean"
      ? record["notifyOnAttention"]
      : DEFAULT_COMPLETION_SOUND_SETTINGS.notifyOnAttention,
    preset: isPreset(record["preset"]) ? record["preset"] : DEFAULT_COMPLETION_SOUND_SETTINGS.preset,
    volume: typeof record["volume"] === "number" ? clampVolume(record["volume"]) : DEFAULT_COMPLETION_SOUND_SETTINGS.volume,
  });
}

function browserStorage(): StorageLike | undefined {
  try {
    return typeof window !== "undefined" ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

function browserAudioContextCtor(): (new () => AudioContext) | undefined {
  if (typeof window === "undefined") return undefined;
  const win = window as Window & { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext };
  return win.AudioContext ?? win.webkitAudioContext;
}

export class CompletionSoundController {
  private readonly storage: StorageLike | undefined;
  private readonly now: () => number;
  private readonly isDocumentHidden: () => boolean;
  private readonly customPlayTone: CompletionSoundDependencies["playTone"];
  private readonly listeners = new Set<SettingsListener>();
  private readonly lastPlayedAt = new Map<string, number>();
  private readonly lastCompletionOrder = new Map<string, number>();
  private settings: CompletionSoundSettings;
  private audioContext: AudioContext | undefined;
  private unlockAttached = false;

  constructor(deps: CompletionSoundDependencies = {}) {
    this.storage = deps.storage !== undefined ? deps.storage : browserStorage();
    this.now = deps.now ?? (() => Date.now());
    this.isDocumentHidden = deps.isDocumentHidden ?? (() => typeof document !== "undefined" && document.hidden);
    this.customPlayTone = deps.playTone;
    this.settings = this.readSettings();
  }

  getSettings(): CompletionSoundSettings {
    return this.settings;
  }

  updateSettings(patch: Partial<CompletionSoundSettings>): CompletionSoundSettings {
    this.settings = normalizeCompletionSoundSettings({ ...this.settings, ...patch });
    this.writeSettings(this.settings);
    for (const listener of this.listeners) listener(this.settings);
    return this.settings;
  }

  resetSettings(): CompletionSoundSettings {
    return this.updateSettings(DEFAULT_COMPLETION_SOUND_SETTINGS);
  }

  subscribe(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  attachUnlockListeners(): void {
    if (this.unlockAttached || typeof window === "undefined") return;
    this.unlockAttached = true;
    window.addEventListener("pointerdown", this.handleUserGesture, { passive: true });
    window.addEventListener("keydown", this.handleUserGesture, { passive: true });
  }

  detachUnlockListeners(): void {
    if (!this.unlockAttached || typeof window === "undefined") return;
    this.unlockAttached = false;
    window.removeEventListener("pointerdown", this.handleUserGesture);
    window.removeEventListener("keydown", this.handleUserGesture);
  }

  playPreview(kind: CompletionSoundKind = "completion"): void {
    this.emitTone(kind, this.settings.preset, this.settings.volume);
  }

  notifyCompletion(event: CompletionSoundEvent): boolean {
    if (!this.settings.enabled) return false;
    const key = `${event.machineId}:${event.sessionId}`;
    if (event.completionOrder !== undefined) {
      const previousOrder = this.lastCompletionOrder.get(key);
      if (previousOrder !== undefined && event.completionOrder <= previousOrder) return false;
      this.lastCompletionOrder.set(key, event.completionOrder);
    }
    if (!this.matchesScope(event.isCurrentSession)) return false;
    if (!this.acquireCooldown(`completion:${key}`)) return false;
    this.emitTone("completion", this.settings.preset, this.settings.volume);
    return true;
  }

  notifyAttention(event: AttentionSoundEvent): boolean {
    if (!this.settings.enabled || !this.settings.notifyOnAttention) return false;
    if (!this.matchesScope(event.isCurrentSession ?? true)) return false;
    if (!this.acquireCooldown(`attention:${event.sessionId}`)) return false;
    this.emitTone("attention", this.settings.preset, this.settings.volume);
    return true;
  }

  private matchesScope(isCurrentSession: boolean): boolean {
    if (this.settings.scope === "all") return true;
    const hidden = this.isDocumentHidden();
    if (this.settings.scope === "background-tab") return hidden;
    return hidden || !isCurrentSession;
  }

  private acquireCooldown(dedupKey: string): boolean {
    const now = this.now();
    const previous = this.lastPlayedAt.get(dedupKey);
    if (previous !== undefined && now - previous < DEDUP_WINDOW_MS) return false;
    this.lastPlayedAt.set(dedupKey, now);
    return true;
  }

  private readSettings(): CompletionSoundSettings {
    if (this.storage === undefined) return DEFAULT_COMPLETION_SOUND_SETTINGS;
    try {
      const raw = this.storage.getItem(COMPLETION_SOUND_STORAGE_KEY);
      if (raw === null || raw === "") return DEFAULT_COMPLETION_SOUND_SETTINGS;
      return normalizeCompletionSoundSettings(JSON.parse(raw));
    } catch {
      return DEFAULT_COMPLETION_SOUND_SETTINGS;
    }
  }

  private writeSettings(settings: CompletionSoundSettings): void {
    if (this.storage === undefined) return;
    try {
      this.storage.setItem(COMPLETION_SOUND_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }

  private readonly handleUserGesture = (): void => {
    const ctx = this.ensureAudioContext();
    if (ctx !== undefined && ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
  };

  private ensureAudioContext(): AudioContext | undefined {
    if (this.audioContext !== undefined) return this.audioContext;
    const Ctor = browserAudioContextCtor();
    if (Ctor === undefined) return undefined;
    try {
      this.audioContext = new Ctor();
      return this.audioContext;
    } catch {
      return undefined;
    }
  }

  private emitTone(kind: CompletionSoundKind, preset: CompletionSoundPreset, volume: number): void {
    if (this.customPlayTone !== undefined) {
      this.customPlayTone(kind, preset, volume);
      return;
    }
    const ctx = this.ensureAudioContext();
    if (ctx === undefined) return;
    const steps = kind === "attention" ? ATTENTION_TONES[preset] : COMPLETION_TONES[preset];
    const schedule = (): void => { this.scheduleSteps(ctx, steps, volume); };
    if (ctx.state === "suspended") {
      void ctx.resume().then(schedule).catch(() => undefined);
      return;
    }
    schedule();
  }

  private scheduleSteps(ctx: AudioContext, steps: readonly ToneStep[], volume: number): void {
    const baseTime = ctx.currentTime + 0.01;
    const peakGain = Math.min(0.28, Math.max(0.02, volume * 0.24));
    for (const step of steps) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(step.frequency, baseTime + step.startOffsetSec);
      const start = baseTime + step.startOffsetSec;
      const end = start + step.durationSec;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peakGain * step.gainScale, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.02);
    }
  }
}

export const completionSound = new CompletionSoundController();
