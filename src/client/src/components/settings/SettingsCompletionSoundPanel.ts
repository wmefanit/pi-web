import { css, html, LitElement, type TemplateResult } from "lit";
import { customElement, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import {
  completionSound,
  DEFAULT_COMPLETION_SOUND_SETTINGS,
  type CompletionSoundPreset,
  type CompletionSoundScope,
  type CompletionSoundSettings,
} from "../../completionSound";
import { stylesheetIntegrationCapability } from "../../plugins/styles";
import { uiButtonStyles } from "../ui/controlStyles";
import { uiFormStyles } from "../ui/formStyles";
import { uiSettingsStyles } from "../ui/settingsStyles";

@customElement("settings-completion-sound-panel")
export class SettingsCompletionSoundPanel extends LitElement {
  private unsubscribe: (() => void) | undefined;

  @state() private settings: CompletionSoundSettings = completionSound.getSettings();

  constructor() {
    super();
    stylesheetIntegrationCapability.createController(this);
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.settings = completionSound.getSettings();
    this.unsubscribe = completionSound.subscribe((next) => { this.settings = next; });
  }

  override disconnectedCallback(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    super.disconnectedCallback();
  }

  private isDefault(): boolean {
    const s = this.settings;
    const d = DEFAULT_COMPLETION_SOUND_SETTINGS;
    return s.enabled === d.enabled
      && s.scope === d.scope
      && s.notifyOnAttention === d.notifyOnAttention
      && s.preset === d.preset
      && s.volume === d.volume;
  }

  private handleEnabledChange(event: Event): void {
    if (event.target instanceof HTMLInputElement) {
      completionSound.updateSettings({ enabled: event.target.checked });
    }
  }

  private handleAttentionChange(event: Event): void {
    if (event.target instanceof HTMLInputElement) {
      completionSound.updateSettings({ notifyOnAttention: event.target.checked });
    }
  }

  private handleScopeChange(event: Event): void {
    if (event.target instanceof HTMLSelectElement) {
      completionSound.updateSettings({ scope: event.target.value as CompletionSoundScope });
    }
  }

  private handlePresetChange(event: Event): void {
    if (event.target instanceof HTMLSelectElement) {
      completionSound.updateSettings({ preset: event.target.value as CompletionSoundPreset });
    }
  }

  private handleVolumeChange(event: Event): void {
    if (event.target instanceof HTMLInputElement) {
      completionSound.updateSettings({ volume: Number(event.target.value) / 100 });
    }
  }

  override render(): TemplateResult {
    const volumePercent = Math.round(this.settings.volume * 100);
    const controlsDisabled = !this.settings.enabled;
    return html`
      <section class="ui-settings-section" aria-labelledby="completion-sound-heading">
        <header class="ui-settings-heading">
          <h3 id="completion-sound-heading">任务完成提示音</h3>
          <p>仅保存在当前浏览器，立即生效，无需重启服务。</p>
        </header>

        <div class="ui-settings-fields">
          <div class="ui-form-field">
            <label class="ui-checkbox-field">
              <input
                type="checkbox"
                id="completion-sound-enabled"
                .checked=${live(this.settings.enabled)}
                @change=${(event: Event) => { this.handleEnabledChange(event); }}
              >
              <span>启用提示音</span>
            </label>
          </div>

          <label class="ui-form-field">
            <span>触发时机</span>
            <select
              class="ui-select"
              .value=${this.settings.scope}
              ?disabled=${controlsDisabled}
              @change=${(event: Event) => { this.handleScopeChange(event); }}
            >
              <option value="all">所有任务完成都响（含当前会话）</option>
              <option value="background">仅后台标签页或非当前会话完成时响</option>
              <option value="background-tab">仅浏览器标签页在后台时响</option>
            </select>
          </label>

          <div class="ui-form-field">
            <label class="ui-checkbox-field">
              <input
                type="checkbox"
                id="completion-sound-attention"
                .checked=${live(this.settings.notifyOnAttention)}
                ?disabled=${controlsDisabled}
                @change=${(event: Event) => { this.handleAttentionChange(event); }}
              >
              <span>需要人工确认/弹窗时也提示（区分音色）</span>
            </label>
          </div>

          <label class="ui-form-field">
            <span>提示音色</span>
            <select
              class="ui-select"
              .value=${this.settings.preset}
              ?disabled=${controlsDisabled}
              @change=${(event: Event) => { this.handlePresetChange(event); }}
            >
              <option value="chime">清脆双音</option>
              <option value="ding">单音铃声</option>
              <option value="soft">柔和双音</option>
            </select>
          </label>

          <label class="ui-form-field">
            <span>音量：${volumePercent}%</span>
            <input
              class="sound-volume-range"
              type="range"
              min="10"
              max="100"
              step="5"
              .value=${String(volumePercent)}
              ?disabled=${controlsDisabled}
              @input=${(event: Event) => { this.handleVolumeChange(event); }}
            >
          </label>
        </div>

        <div class="ui-settings-actions">
          <button type="button" class="ui-button ui-button--action" @click=${() => { completionSound.playPreview("completion"); }}>试听完成音</button>
          <button type="button" class="ui-button ui-button--action" @click=${() => { completionSound.playPreview("attention"); }}>试听确认音</button>
          <button type="button" class="ui-button ui-button--action" ?disabled=${this.isDefault()} @click=${() => { completionSound.resetSettings(); }}>恢复默认</button>
        </div>
      </section>
    `;
  }

  static override styles = [uiButtonStyles, uiFormStyles, uiSettingsStyles, css`
    :host { display: block; }
    p { margin: 0; color: var(--pi-muted); line-height: 1.45; }
    .sound-volume-range { width: 100%; max-width: 260px; accent-color: var(--pi-accent); }
  `];
}
