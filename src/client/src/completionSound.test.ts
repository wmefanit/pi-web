import { describe, expect, it, vi } from "vitest";
import {
  COMPLETION_SOUND_STORAGE_KEY,
  CompletionSoundController,
  DEFAULT_COMPLETION_SOUND_SETTINGS,
  normalizeCompletionSoundSettings,
} from "./completionSound";

function createMemoryStorage(initial?: Record<string, string>) {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
  };
}

describe("CompletionSoundController", () => {
  it("loads defaults and persists settings updates to storage", () => {
    const storage = createMemoryStorage();
    const controller = new CompletionSoundController({ storage, playTone: vi.fn() });
    expect(controller.getSettings()).toEqual(DEFAULT_COMPLETION_SOUND_SETTINGS);

    const updated = controller.updateSettings({ scope: "background", preset: "soft", volume: 0.75 });
    expect(updated).toEqual({
      enabled: true,
      scope: "background",
      notifyOnAttention: true,
      preset: "soft",
      volume: 0.75,
    });
    expect(JSON.parse(storage.getItem(COMPLETION_SOUND_STORAGE_KEY) ?? "{}")).toEqual(updated);

    const reloaded = new CompletionSoundController({ storage, playTone: vi.fn() });
    expect(reloaded.getSettings()).toEqual(updated);
  });

  it("sanitizes invalid stored values", () => {
    expect(normalizeCompletionSoundSettings({
      enabled: "yes",
      scope: "invalid",
      notifyOnAttention: 1,
      preset: "loud",
      volume: 99,
    })).toEqual({
      ...DEFAULT_COMPLETION_SOUND_SETTINGS,
      volume: 1,
    });
  });

  it("respects scope filtering for all, background, and background-tab", () => {
    let hidden = false;
    let time = 1000;
    const playTone = vi.fn();
    const controller = new CompletionSoundController({
      storage: createMemoryStorage(),
      now: () => time,
      isDocumentHidden: () => hidden,
      playTone,
    });

    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s1", isCurrentSession: true })).toBe(true);
    expect(playTone).toHaveBeenCalledTimes(1);

    controller.updateSettings({ scope: "background" });
    time += 2000;
    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s1", isCurrentSession: true })).toBe(false);
    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s2", isCurrentSession: false })).toBe(true);
    expect(playTone).toHaveBeenCalledTimes(2);

    controller.updateSettings({ scope: "background-tab" });
    time += 2000;
    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s2", isCurrentSession: false })).toBe(false);
    hidden = true;
    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s2", isCurrentSession: false })).toBe(true);
    expect(playTone).toHaveBeenCalledTimes(3);
  });

  it("deduplicates unread and working-to-idle events for the same completion", () => {
    let time = 5000;
    const playTone = vi.fn();
    const controller = new CompletionSoundController({
      storage: createMemoryStorage(),
      now: () => time,
      isDocumentHidden: () => false,
      playTone,
    });

    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s1", completionOrder: 3, isCurrentSession: true })).toBe(true);
    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s1", isCurrentSession: true })).toBe(false);
    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s1", completionOrder: 3, isCurrentSession: true })).toBe(false);

    time += 2000;
    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s1", completionOrder: 3, isCurrentSession: true })).toBe(false);
    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s1", completionOrder: 4, isCurrentSession: true })).toBe(true);
    expect(playTone).toHaveBeenCalledTimes(2);
  });

  it("supports attention sound toggle and allows preview even when disabled", () => {
    const playTone = vi.fn();
    const controller = new CompletionSoundController({
      storage: createMemoryStorage(),
      now: () => 1000,
      isDocumentHidden: () => false,
      playTone,
    });

    expect(controller.notifyAttention({ sessionId: "s1" })).toBe(true);
    expect(playTone).toHaveBeenLastCalledWith("attention", "chime", 0.5);

    controller.updateSettings({ notifyOnAttention: false });
    expect(controller.notifyAttention({ sessionId: "s2" })).toBe(false);

    controller.updateSettings({ enabled: false });
    expect(controller.notifyCompletion({ machineId: "local", sessionId: "s3", isCurrentSession: true })).toBe(false);
    controller.playPreview("completion");
    expect(playTone).toHaveBeenCalledTimes(2);
  });
});
