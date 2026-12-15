<script lang="ts">
  import { onDestroy } from "svelte";
  import { cubicOut } from "svelte/easing";
  import { fade, scale } from "svelte/transition";
  import {
    Button,
    Dialog,
    Input,
    Label,
    RadioGroup,
    Slider,
    Switch,
    Tabs,
  } from "bits-ui";
  import type {
    AmbientKind,
    AppSettings,
    SubjectItem,
    SubjectTotal,
    ThemeMode,
  } from "../db";
  import { playChime } from "../audio";
  import { SUBJECT_PALETTE, clipText, formatDuration } from "../timer";
  import Icon from "./Icon.svelte";

  interface Props {
    open: boolean;
    settings: AppSettings;
    subjects: SubjectItem[];
    activeSubject: string;
    subjectTotalsToday?: SubjectTotal[];
    subjectTotalsWeek?: SubjectTotal[];
    blockInProgress?: boolean;
    useViewTransition?: boolean;
    onRequestOpenChange?: (next: boolean) => void;
    onSaveSettings: (partial: Partial<AppSettings>) => void;
    onSelectSubject: (name: string) => void;
    onAddSubject: (name: string, color: string) => void;
    onDeleteSubject: (id: number) => void;
    onToggleTheme: (next?: ThemeMode) => void;
  }

  type PrefsTab = "timer" | "sound" | "subjects";
  const TAB_ORDER: Record<PrefsTab, number> = { timer: 0, sound: 1, subjects: 2 };

  const TIMER_PRESETS = [
    { name: "Classic", cadence: "25 / 5", focusMin: 25, shortMin: 5, longMin: 15 },
    { name: "Deep", cadence: "50 / 10", focusMin: 50, shortMin: 10, longMin: 20 },
    { name: "Sprint", cadence: "15 / 3", focusMin: 15, shortMin: 3, longMin: 10 },
  ] as const;

  let {
    open = $bindable(false),
    settings,
    subjects,
    activeSubject,
    subjectTotalsToday = [],
    subjectTotalsWeek = [],
    blockInProgress = false,
    useViewTransition = false,
    onRequestOpenChange,
    onSaveSettings,
    onSelectSubject,
    onAddSubject,
    onDeleteSubject,
    onToggleTheme,
  }: Props = $props();

  function setDialogOpen(next: boolean) {
    if (onRequestOpenChange) {
      onRequestOpenChange(next);
    } else {
      open = next;
    }
  }

  let activeTab = $state<PrefsTab>("timer");
  let newSubjectName = $state("");
  let newSubjectColor = $state<string>(SUBJECT_PALETTE[0]);
  let subjectError = $state("");
  let reducedMotion = $state(false);

  // Local draft strings keep multi-digit typing responsive without cursor jumps
  let drafts = $state({
    focusMin: "",
    shortMin: "",
    longMin: "",
    longBreakEvery: "",
    dailyGoalMin: "",
  });
  let numErrors = $state<Partial<Record<keyof typeof drafts, string>>>({});
  let confirmDeleteId = $state<number | null>(null);
  let confirmTimer: ReturnType<typeof setTimeout> | null = null;
  let wasOpen = false;

  let activeIdx = $derived(TAB_ORDER[activeTab]);

  let todayBySubject = $derived(
    new Map(subjectTotalsToday.map((item) => [item.subject, item.seconds])),
  );
  let weekBySubject = $derived(
    new Map(subjectTotalsWeek.map((item) => [item.subject, item.seconds])),
  );
  let weekTrackedTotal = $derived(
    subjectTotalsWeek.reduce((acc, item) => acc + item.seconds, 0),
  );

  function syncDraftsFromSettings() {
    drafts = {
      focusMin: String(settings.focusMin),
      shortMin: String(settings.shortMin),
      longMin: String(settings.longMin),
      longBreakEvery: String(settings.longBreakEvery),
      dailyGoalMin: String(settings.dailyGoalMin),
    };
  }

  $effect(() => {
    reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (open && !wasOpen) {
      syncDraftsFromSettings();
      numErrors = {};
      subjectError = "";
      confirmDeleteId = null;
    }
    if (!open && wasOpen) {
      numErrors = {};
      subjectError = "";
      confirmDeleteId = null;
      if (confirmTimer) clearTimeout(confirmTimer);
    }
    wasOpen = open;
  });

  function switchTab(next: PrefsTab) {
    if (next === activeTab) return;
    activeTab = next;
    confirmDeleteId = null;
  }

  function applyPreset(preset: (typeof TIMER_PRESETS)[number]) {
    onSaveSettings({
      focusMin: preset.focusMin,
      shortMin: preset.shortMin,
      longMin: preset.longMin,
    });
    drafts = {
      ...drafts,
      focusMin: String(preset.focusMin),
      shortMin: String(preset.shortMin),
      longMin: String(preset.longMin),
    };
    const nextErrors = { ...numErrors };
    delete nextErrors.focusMin;
    delete nextErrors.shortMin;
    delete nextErrors.longMin;
    numErrors = nextErrors;
  }

  function handleAddSubject(e: SubmitEvent) {
    e.preventDefault();
    const cleaned = clipText(newSubjectName, 40);
    if (!cleaned) {
      subjectError = "Enter a subject name.";
      return;
    }
    subjectError = "";
    onAddSubject(cleaned, newSubjectColor);
    newSubjectName = "";
  }

  function updateNumber(
    key: keyof typeof drafts,
    raw: string,
    min: number,
    max: number,
    label: string,
  ) {
    drafts[key] = raw;
    const trimmed = raw.trim();
    const value = Number(trimmed);
    if (trimmed === "" || !Number.isFinite(value) || !Number.isInteger(value)) {
      numErrors = { ...numErrors, [key]: `${label}: enter a whole number (${min}–${max}).` };
      return;
    }
    if (value < min || value > max) {
      numErrors = { ...numErrors, [key]: `${label} must be between ${min} and ${max}.` };
      return;
    }
    const next = { ...numErrors };
    delete next[key];
    numErrors = next;
    if (settings[key] !== value) {
      onSaveSettings({ [key]: value });
    }
  }

  function restoreNumberIfInvalid(key: keyof typeof drafts) {
    if (!numErrors[key]) return;
    drafts = { ...drafts, [key]: String(settings[key]) };
    const next = { ...numErrors };
    delete next[key];
    numErrors = next;
  }

  function requestDeleteSubject(id: number) {
    if (confirmDeleteId === id) {
      confirmDeleteId = null;
      if (confirmTimer) clearTimeout(confirmTimer);
      onDeleteSubject(id);
      return;
    }
    confirmDeleteId = id;
    if (confirmTimer) clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => {
      confirmDeleteId = null;
    }, 3500);
  }

  function paneOffset(tab: PrefsTab): number {
    return Math.sign(TAB_ORDER[tab] - activeIdx);
  }

  function subjectStatLabel(name: string): string {
    const today = todayBySubject.get(name) ?? 0;
    const week = weekBySubject.get(name) ?? 0;
    if (today >= 60 && week > today) {
      return `${formatDuration(today)} today · ${formatDuration(week)} 7d`;
    }
    if (today >= 60) return `${formatDuration(today)} today`;
    if (week >= 60) return `${formatDuration(week)} · 7d`;
    return "No recent blocks";
  }

  let activePresetName = $derived(
    TIMER_PRESETS.find(
      (p) =>
        p.focusMin === settings.focusMin &&
        p.shortMin === settings.shortMin &&
        p.longMin === settings.longMin,
    )?.name ?? "",
  );

  onDestroy(() => {
    if (confirmTimer) clearTimeout(confirmTimer);
  });
</script>

<Dialog.Root bind:open={() => open, (next) => setDialogOpen(next)}>
  <Dialog.Portal>
    <Dialog.Overlay forceMount>
      {#snippet child({ props, open: isOpen })}
        {#if isOpen}
          <div
            {...props}
            class="dialog-overlay"
            transition:fade={{ duration: useViewTransition ? 0 : reducedMotion ? 100 : 180, easing: cubicOut }}
          ></div>
        {/if}
      {/snippet}
    </Dialog.Overlay>
    <Dialog.Content forceMount>
      {#snippet child({ props, open: isOpen })}
        {#if isOpen}
          <div class="dialog-stage">
            <div
              {...props}
              class="dialog-content prefs-dialog vt-prefs-el"
              transition:scale={{
                start: useViewTransition || reducedMotion ? 1 : 0.97,
                opacity: useViewTransition ? 1 : 0,
                duration: useViewTransition || reducedMotion ? 0 : 210,
                easing: cubicOut,
              }}
            >
              <div class="dialog-head prefs-head">
                <div>
                  <Dialog.Title class="dialog-title">Study preferences</Dialog.Title>
                  <Dialog.Description class="prefs-desc">
                    Every change applies directly to your desk and saves locally.
                  </Dialog.Description>
                </div>
                <Dialog.Close class="btn-icon prefs-close" aria-label="Close preferences">
                  <Icon name="close" size={16} />
                </Dialog.Close>
              </div>

              <Tabs.Root
                value={activeTab}
                onValueChange={(v) => switchTab(v as PrefsTab)}
                class="prefs-tabs"
              >
                <Tabs.List class="prefs-tablist" aria-label="Preference categories">
                  <span
                    class="prefs-indicator"
                    style:transform={`translate3d(${activeIdx * 100}%, 0, 0)`}
                    aria-hidden="true"
                  ></span>
                  <Tabs.Trigger value="timer" class="prefs-tab">Timer &amp; desk</Tabs.Trigger>
                  <Tabs.Trigger value="sound" class="prefs-tab">Sound &amp; audio</Tabs.Trigger>
                  <Tabs.Trigger value="subjects" class="prefs-tab">Subjects</Tabs.Trigger>
                </Tabs.List>

                <div class="prefs-stage">
                  <Tabs.Content value="timer">
                    {#snippet child({ props: paneProps })}
                      <section
                        {...paneProps}
                        hidden={undefined}
                        class="prefs-pane pane-timer"
                        style:--pane-dir={paneOffset("timer")}
                        aria-hidden={activeTab !== "timer"}
                        inert={activeTab !== "timer" ? true : undefined}
                        aria-label="Timer and desk preferences"
                      >
                        {#if blockInProgress}
                          <p class="block-hint" role="status">
                            Block in progress — updated durations apply on reset or next block.
                          </p>
                        {/if}

                        <div class="preset-grid" role="group" aria-label="Timer presets">
                          {#each TIMER_PRESETS as preset}
                            <Button.Root
                              type="button"
                              class="preset-chip"
                              data-active={activePresetName === preset.name}
                              onclick={() => applyPreset(preset)}
                            >
                              <span class="preset-name">{preset.name}</span>
                              <span class="preset-cadence tabular">{preset.cadence}</span>
                            </Button.Root>
                          {/each}
                        </div>

                        <div class="num-block">
                          <div class="num-row-3">
                            <div class="field">
                              <Label.Root class="field-label" for="pref-focus">Focus (min)</Label.Root>
                              <Input.Root
                                id="pref-focus"
                                type="number"
                                min="1"
                                max="180"
                                class="field-control tabular"
                                aria-invalid={Boolean(numErrors.focusMin)}
                                value={drafts.focusMin}
                                oninput={(e) =>
                                  updateNumber("focusMin", e.currentTarget.value, 1, 180, "Focus")}
                                onblur={() => restoreNumberIfInvalid("focusMin")}
                              />
                            </div>
                            <div class="field">
                              <Label.Root class="field-label" for="pref-short">Short break (min)</Label.Root>
                              <Input.Root
                                id="pref-short"
                                type="number"
                                min="1"
                                max="60"
                                class="field-control tabular"
                                aria-invalid={Boolean(numErrors.shortMin)}
                                value={drafts.shortMin}
                                oninput={(e) =>
                                  updateNumber("shortMin", e.currentTarget.value, 1, 60, "Short break")}
                                onblur={() => restoreNumberIfInvalid("shortMin")}
                              />
                            </div>
                            <div class="field">
                              <Label.Root class="field-label" for="pref-long">Long break (min)</Label.Root>
                              <Input.Root
                                id="pref-long"
                                type="number"
                                min="1"
                                max="90"
                                class="field-control tabular"
                                aria-invalid={Boolean(numErrors.longMin)}
                                value={drafts.longMin}
                                oninput={(e) =>
                                  updateNumber("longMin", e.currentTarget.value, 1, 90, "Long break")}
                                onblur={() => restoreNumberIfInvalid("longMin")}
                              />
                            </div>
                          </div>

                          <div class="num-row-2">
                            <div class="field">
                              <Label.Root class="field-label" for="pref-cycle">Long break every (blocks)</Label.Root>
                              <Input.Root
                                id="pref-cycle"
                                type="number"
                                min="2"
                                max="8"
                                class="field-control tabular"
                                aria-invalid={Boolean(numErrors.longBreakEvery)}
                                value={drafts.longBreakEvery}
                                oninput={(e) =>
                                  updateNumber(
                                    "longBreakEvery",
                                    e.currentTarget.value,
                                    2,
                                    8,
                                    "Long break cycle",
                                  )}
                                onblur={() => restoreNumberIfInvalid("longBreakEvery")}
                              />
                            </div>
                            <div class="field">
                              <div class="label-between">
                                <Label.Root class="field-label" for="pref-goal">Daily goal (min)</Label.Root>
                                <span class="label-meta tabular">{formatDuration(settings.dailyGoalMin * 60)}</span>
                              </div>
                              <Input.Root
                                id="pref-goal"
                                type="number"
                                min="15"
                                max="720"
                                step="15"
                                class="field-control tabular"
                                aria-invalid={Boolean(numErrors.dailyGoalMin)}
                                value={drafts.dailyGoalMin}
                                oninput={(e) =>
                                  updateNumber(
                                    "dailyGoalMin",
                                    e.currentTarget.value,
                                    15,
                                    720,
                                    "Daily goal",
                                  )}
                                onblur={() => restoreNumberIfInvalid("dailyGoalMin")}
                              />
                            </div>
                          </div>
                        </div>

                        {#each Object.values(numErrors) as err}
                          {#if err}
                            <p class="field-error" role="alert">{err}</p>
                          {/if}
                        {/each}

                        <div class="toggles-group">
                          <div class="switch-row">
                            <Label.Root class="switch-label" for="sw-break">Auto-start breaks</Label.Root>
                            <Switch.Root
                              id="sw-break"
                              checked={settings.autoStartBreak}
                              onCheckedChange={(v) => onSaveSettings({ autoStartBreak: v })}
                              class="switch-root"
                            >
                              <Switch.Thumb class="switch-thumb" />
                            </Switch.Root>
                          </div>

                          <div class="switch-row">
                            <Label.Root class="switch-label" for="sw-focus">Auto-start focus after break</Label.Root>
                            <Switch.Root
                              id="sw-focus"
                              checked={settings.autoStartFocus}
                              onCheckedChange={(v) => onSaveSettings({ autoStartFocus: v })}
                              class="switch-root"
                            >
                              <Switch.Thumb class="switch-thumb" />
                            </Switch.Root>
                          </div>

                          <div class="switch-row">
                            <span class="switch-label">Appearance</span>
                            <div class="theme-toggle-pair" role="group" aria-label="Color theme">
                              <Button.Root
                                type="button"
                                class="theme-opt"
                                data-active={settings.theme === "light"}
                                onclick={() => {
                                  if (settings.theme !== "light") onToggleTheme("light");
                                }}
                              >
                                <Icon name="sun" size={13} />
                                <span>Daylight</span>
                              </Button.Root>
                              <Button.Root
                                type="button"
                                class="theme-opt"
                                data-active={settings.theme === "dark"}
                                onclick={() => {
                                  if (settings.theme !== "dark") onToggleTheme("dark");
                                }}
                              >
                                <Icon name="moon" size={13} />
                                <span>Evening</span>
                              </Button.Root>
                            </div>
                          </div>
                        </div>
                      </section>
                    {/snippet}
                  </Tabs.Content>

                  <Tabs.Content value="sound">
                    {#snippet child({ props: paneProps })}
                      <section
                        {...paneProps}
                        hidden={undefined}
                        class="prefs-pane pane-sound"
                        style:--pane-dir={paneOffset("sound")}
                        aria-hidden={activeTab !== "sound"}
                        inert={activeTab !== "sound" ? true : undefined}
                        aria-label="Sound and ambient audio preferences"
                      >
                        <div class="sound-block">
                          <div class="switch-row">
                            <div>
                              <Label.Root class="switch-label" for="sw-chime">Completion chime</Label.Root>
                              <p class="sound-caption">Soft harmonic bell at the end of a timer interval.</p>
                            </div>
                            <Switch.Root
                              id="sw-chime"
                              checked={settings.chimeEnabled}
                              onCheckedChange={(v) => onSaveSettings({ chimeEnabled: v })}
                              class="switch-root"
                            >
                              <Switch.Thumb class="switch-thumb" />
                            </Switch.Root>
                          </div>

                          <div class="slider-field" class:dimmed={!settings.chimeEnabled}>
                            <div class="slider-head">
                              <span>Chime volume</span>
                              <div class="slider-head-right">
                                <span class="muted tabular">{Math.round(settings.chimeVolume * 100)}%</span>
                                <Button.Root
                                  type="button"
                                  class="preview-btn"
                                  disabled={!settings.chimeEnabled}
                                  onclick={() => playChime(settings.chimeVolume)}
                                >
                                  Preview
                                </Button.Root>
                              </div>
                            </div>
                            <Slider.Root
                              type="single"
                              min={0}
                              max={100}
                              step={5}
                              disabled={!settings.chimeEnabled}
                              value={Math.round(settings.chimeVolume * 100)}
                              onValueChange={(v) => onSaveSettings({ chimeVolume: v / 100 })}
                              aria-label="Chime volume"
                              class="slider-root"
                            >
                              {#snippet children()}
                                <span class="slider-track">
                                  <Slider.Range class="slider-range" />
                                </span>
                                <Slider.Thumb index={0} aria-label="Chime volume" class="slider-thumb" />
                              {/snippet}
                            </Slider.Root>
                          </div>
                        </div>

                        <div class="sound-block">
                          <div class="sound-head">
                            <div>
                              <span class="switch-label">Ambient soundscape</span>
                              <p class="sound-caption">Continuous background texture generated locally.</p>
                            </div>
                            <span class="sound-sub">Synced with top-bar Audio (M)</span>
                          </div>

                          <RadioGroup.Root
                            value={settings.ambientKind}
                            onValueChange={(v) => onSaveSettings({ ambientKind: v as AmbientKind })}
                            class="ambient-pills"
                            aria-label="Ambient soundscape"
                          >
                            {#each [["off", "Off"], ["brown", "Brown noise"], ["rain", "Rain"]] as [val, text]}
                              <RadioGroup.Item value={val} class="ambient-pill">
                                {text}
                              </RadioGroup.Item>
                            {/each}
                          </RadioGroup.Root>

                          <div class="slider-field" class:dimmed={settings.ambientKind === "off"}>
                            <div class="slider-head">
                              <span>Ambient volume</span>
                              <span class="muted tabular">{Math.round(settings.ambientVolume * 100)}%</span>
                            </div>
                            <Slider.Root
                              type="single"
                              min={0}
                              max={100}
                              step={5}
                              disabled={settings.ambientKind === "off"}
                              value={Math.round(settings.ambientVolume * 100)}
                              onValueChange={(v) => onSaveSettings({ ambientVolume: v / 100 })}
                              aria-label="Ambient volume"
                              class="slider-root"
                            >
                              {#snippet children()}
                                <span class="slider-track">
                                  <Slider.Range class="slider-range" />
                                </span>
                                <Slider.Thumb index={0} aria-label="Ambient volume" class="slider-thumb" />
                              {/snippet}
                            </Slider.Root>
                          </div>
                        </div>
                      </section>
                    {/snippet}
                  </Tabs.Content>

                  <Tabs.Content value="subjects">
                    {#snippet child({ props: paneProps })}
                      <section
                        {...paneProps}
                        hidden={undefined}
                        class="prefs-pane pane-subjects"
                        style:--pane-dir={paneOffset("subjects")}
                        aria-hidden={activeTab !== "subjects"}
                        inert={activeTab !== "subjects" ? true : undefined}
                        aria-label="Study subjects"
                      >
                        <div class="subj-composer">
                          <form class="subj-add" onsubmit={handleAddSubject}>
                            <Label.Root class="sr-only" for="new-subj-input">New subject name</Label.Root>
                            <Input.Root
                              id="new-subj-input"
                              type="text"
                              maxlength={40}
                              dir="auto"
                              placeholder="Add or recolor subject (e.g. Organic Chemistry)"
                              aria-label="New subject name"
                              aria-invalid={Boolean(subjectError)}
                              class="field-control subj-name-input"
                              bind:value={newSubjectName}
                              oninput={() => {
                                if (subjectError) subjectError = "";
                              }}
                            />
                            <Button.Root class="btn-secondary" type="submit">Add</Button.Root>
                          </form>

                          {#if subjectError}
                            <p class="field-error" role="alert">{subjectError}</p>
                          {/if}

                          <div class="palette-bar">
                            <RadioGroup.Root
                              bind:value={newSubjectColor}
                              orientation="horizontal"
                              class="palette-row"
                              aria-label="Subject color"
                            >
                              {#each SUBJECT_PALETTE as hex}
                                <RadioGroup.Item
                                  value={hex}
                                  class="color-swatch"
                                  style={`background:${hex}`}
                                  aria-label={`Select color ${hex}`}
                                />
                              {/each}
                            </RadioGroup.Root>
                            <span class="palette-hint">Tag color</span>
                          </div>
                        </div>

                        <div class="roster-header">
                          <span class="roster-title tabular">{subjects.length} subjects</span>
                          <span class="roster-hint">
                            {#if weekTrackedTotal >= 60}
                              Click row to focus · {formatDuration(weekTrackedTotal)} tracked (7d)
                            {:else}
                              Click row to set active on Focus Desk
                            {/if}
                          </span>
                        </div>

                        <ul class="subj-roster">
                          {#each subjects as subj (subj.id)}
                            {@const isCurrent = subj.name === activeSubject}
                            <li
                              class="subj-row"
                              class:active={isCurrent}
                              class:confirming={confirmDeleteId === subj.id}
                            >
                              <Button.Root
                                type="button"
                                class="subj-select-btn"
                                onclick={() => onSelectSubject(subj.name)}
                                aria-pressed={isCurrent}
                                aria-label={`Set ${subj.name} as active subject`}
                              >
                                <span class="subj-main">
                                  <span class="subj-dot" style:background={subj.color}></span>
                                  <span class="subj-label" dir="auto" title={subj.name}>{subj.name}</span>
                                  {#if isCurrent}
                                    <span class="active-tag">Active</span>
                                  {/if}
                                </span>
                                <span class="subj-stats tabular">{subjectStatLabel(subj.name)}</span>
                              </Button.Root>
                              {#if subjects.length > 1}
                                <Button.Root
                                  type="button"
                                  class="chip-del"
                                  onclick={() => requestDeleteSubject(subj.id)}
                                  aria-label={confirmDeleteId === subj.id
                                    ? `Confirm delete ${subj.name}`
                                    : `Delete ${subj.name}`}
                                >
                                  {#if confirmDeleteId === subj.id}
                                    <span class="confirm-text">Delete?</span>
                                  {:else}
                                    <Icon name="close" size={13} />
                                  {/if}
                                </Button.Root>
                              {/if}
                            </li>
                          {/each}
                        </ul>
                      </section>
                    {/snippet}
                  </Tabs.Content>
                </div>
              </Tabs.Root>

              <div class="dialog-footer prefs-footer">
                <span class="prefs-summary tabular">
                  {settings.focusMin}m focus · {settings.shortMin}m / {settings.longMin}m breaks · {formatDuration(settings.dailyGoalMin * 60)} goal
                </span>
                <Dialog.Close class="btn-primary" type="button">Done</Dialog.Close>
              </div>
            </div>
          </div>
        {/if}
      {/snippet}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.prefs-dialog) {
    width: min(568px, 100%);
    gap: 14px;
  }

  .prefs-head {
    align-items: flex-start;
  }

  :global(.prefs-desc) {
    margin: 2px 0 0;
    font-size: 0.8125rem;
    color: var(--ink-muted);
  }

  :global(.prefs-tabs) {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  :global(.prefs-tablist) {
    position: relative;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding: 3px;
    border-radius: var(--radius-md);
    background: var(--bg-shell);
  }

  .prefs-indicator {
    position: absolute;
    top: 3px;
    bottom: 3px;
    left: 3px;
    width: calc((100% - 6px) / 3);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    box-shadow: var(--shadow-sm);
    transition:
      transform var(--motion-dur) var(--ease-out),
      background-color var(--color-dur) var(--ease-out),
      box-shadow var(--color-dur) var(--ease-out);
    pointer-events: none;
  }

  :global(.prefs-tab) {
    position: relative;
    z-index: 1;
    border: 0;
    background: transparent;
    color: var(--ink-secondary);
    font-size: 0.8125rem;
    font-weight: 600;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: color var(--color-dur) var(--ease-out);
  }

  :global(.prefs-tab:hover),
  :global(.prefs-tab[data-state="active"]) {
    color: var(--ink);
  }

  /* Overlapping grid keeps height constant across all tabs without fixed magic heights */
  .prefs-stage {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: "pane";
    align-items: stretch;
    min-width: 0;
    padding: 4px;
    margin: -4px;
    overflow: hidden;
  }

  .prefs-pane {
    grid-area: pane;
    min-width: 0;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    gap: 12px;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transform: translate3d(calc(var(--pane-dir, 0) * 14px), 0, 0);
    transition:
      opacity 100ms var(--ease-out),
      transform 160ms var(--ease-out),
      visibility 0ms linear 160ms;
  }

  .prefs-pane[data-state="active"] {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
    z-index: 1;
    transform: translate3d(0, 0, 0);
    transition:
      opacity 190ms var(--ease-out) 55ms,
      transform 220ms var(--ease-out) 55ms,
      visibility 0ms linear 0ms;
  }

  .block-hint {
    margin: 0;
    padding: 8px 11px;
    border-radius: var(--radius-sm);
    background: var(--mode-soft);
    color: var(--ink);
    font-size: 0.8rem;
    font-weight: 500;
  }

  /* Timer & Desk Tab */
  .preset-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  :global(.preset-chip) {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-shell);
    color: var(--ink-secondary);
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color var(--color-dur) var(--ease-out),
      border-color var(--color-dur) var(--ease-out),
      color var(--color-dur) var(--ease-out);
  }

  :global(.preset-chip:hover) {
    background: var(--bg-subtle);
    color: var(--ink);
  }

  :global(.preset-chip[data-active="true"]) {
    background: var(--mode-soft);
    border-color: var(--mode-accent);
    color: var(--ink);
  }

  .preset-cadence {
    font-size: 0.75rem;
    color: var(--ink-muted);
    font-weight: 600;
  }

  :global(.preset-chip[data-active="true"]) .preset-cadence {
    color: var(--mode-accent);
  }

  .num-block {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .num-row-3 {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }

  .num-row-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .label-between {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
  }

  .label-meta {
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--mode-accent);
  }

  :global(.field-label) {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--ink-secondary);
  }

  .toggles-group {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 13px 15px;
    border-radius: var(--radius-md);
    background: var(--bg-shell);
  }

  .switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 24px;
  }

  :global(.switch-label) {
    font-size: 0.84rem;
    font-weight: 600;
    color: var(--ink);
    cursor: pointer;
  }

  :global(.switch-root) {
    flex-shrink: 0;
    width: 40px;
    height: 22px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    padding: 2px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    transition:
      background-color var(--color-dur) var(--ease-out),
      border-color var(--color-dur) var(--ease-out);
  }

  :global(.switch-root[data-state="checked"]) {
    background: var(--mode-accent);
    border-color: var(--mode-accent);
  }

  :global(.switch-thumb) {
    width: 16px;
    height: 16px;
    border-radius: 999px;
    background: var(--bg-elevated);
    box-shadow: var(--shadow-sm);
    transition: transform var(--motion-dur) var(--ease-out);
  }

  :global(.switch-root[data-state="checked"] .switch-thumb) {
    transform: translateX(18px);
  }

  .theme-toggle-pair {
    display: inline-flex;
    gap: 3px;
    padding: 3px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  :global(.theme-opt) {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--ink-secondary);
    font-size: 0.76rem;
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color var(--color-dur) var(--ease-out),
      color var(--color-dur) var(--ease-out);
  }

  :global(.theme-opt[data-active="true"]) {
    background: var(--bg-elevated);
    color: var(--ink);
    box-shadow: var(--shadow-sm);
  }

  /* Sound & Audio Tab */
  .pane-sound {
    display: grid;
    grid-template-rows: 1fr 1fr;
    gap: 12px;
  }

  .sound-block {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 12px;
    padding: 15px 16px;
    border-radius: var(--radius-md);
    background: var(--bg-shell);
  }

  .sound-caption {
    margin: 2px 0 0;
    font-size: 0.76rem;
    color: var(--ink-muted);
  }

  .sound-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  .sound-sub {
    font-size: 0.74rem;
    color: var(--ink-muted);
    white-space: nowrap;
  }

  :global(.ambient-pills) {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  :global(.ambient-pill) {
    height: 34px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    color: var(--ink-secondary);
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color var(--color-dur) var(--ease-out),
      border-color var(--color-dur) var(--ease-out),
      color var(--color-dur) var(--ease-out);
  }

  :global(.ambient-pill:hover) {
    background: var(--bg-subtle);
    color: var(--ink);
  }

  :global(.ambient-pill[data-state="checked"]) {
    background: var(--mode-soft);
    border-color: var(--mode-accent);
    color: var(--ink);
  }

  .slider-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: opacity 180ms var(--ease-out);
  }

  .slider-field.dimmed {
    opacity: 0.45;
  }

  .slider-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 0.8125rem;
    color: var(--ink-secondary);
  }

  .slider-head-right {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  :global(.preview-btn) {
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--ink);
    font-size: 0.75rem;
    font-weight: 600;
    padding: 3px 9px;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  :global(.preview-btn:hover:not(:disabled)) {
    background: var(--bg-subtle);
  }

  :global(.preview-btn:disabled) {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .muted {
    color: var(--ink-muted);
  }

  /* Subjects Tab */
  .pane-subjects {
    gap: 10px;
  }

  .subj-composer {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
    border-radius: var(--radius-md);
    background: var(--bg-shell);
  }

  .subj-add {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  :global(.subj-name-input) {
    flex: 1;
    min-width: 0;
  }

  .palette-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  :global(.palette-row) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 9px;
  }

  .palette-hint {
    font-size: 0.75rem;
    color: var(--ink-muted);
    white-space: nowrap;
  }

  :global(.color-swatch) {
    width: 22px;
    height: 22px;
    border-radius: 999px;
    border: 2px solid transparent;
    cursor: pointer;
    padding: 0;
    transition: transform 140ms var(--ease-out), box-shadow 140ms var(--ease-out);
  }

  :global(.color-swatch[data-state="checked"]) {
    transform: scale(1.1);
    box-shadow: 0 0 0 2px var(--bg-shell), 0 0 0 4px var(--ink);
  }

  .roster-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    padding: 2px 2px 0;
  }

  .roster-title {
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--ink-secondary);
  }

  .roster-hint {
    font-size: 0.75rem;
    color: var(--ink-muted);
  }

  .subj-roster {
    list-style: none;
    padding: 0;
    margin: 0;
    flex: 1;
    min-height: 0;
    max-height: 210px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
    scrollbar-width: thin;
    scrollbar-color: var(--border) transparent;
  }

  .subj-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 4px 6px 4px 4px;
    border-radius: var(--radius-sm);
    background: var(--bg-shell);
    border: 1px solid var(--border);
    transition:
      background-color var(--color-dur) var(--ease-out),
      border-color var(--color-dur) var(--ease-out);
  }

  .subj-row:hover {
    border-color: var(--border-strong);
  }

  .subj-row.active {
    background: var(--mode-soft);
    border-color: var(--mode-accent);
  }

  .subj-row.confirming {
    border-color: var(--danger);
    background: var(--danger-soft);
  }

  :global(.subj-select-btn) {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    border: 0;
    background: transparent;
    color: var(--ink);
    font-size: 0.825rem;
    font-weight: 500;
    padding: 5px 8px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    text-align: left;
  }

  .subj-main {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    min-width: 0;
  }

  .subj-label {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .subj-row.active .subj-label {
    font-weight: 600;
  }

  .active-tag {
    flex-shrink: 0;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--bg-elevated);
    font-size: 0.69rem;
    font-weight: 700;
    color: var(--mode-accent);
  }

  .subj-stats {
    flex-shrink: 0;
    font-size: 0.75rem;
    color: var(--ink-muted);
  }

  :global(.chip-del) {
    flex-shrink: 0;
    border: 0;
    background: transparent;
    color: var(--ink-muted);
    cursor: pointer;
    min-width: 26px;
    height: 26px;
    padding: 0 5px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--radius-sm);
  }

  :global(.chip-del:hover) {
    color: var(--danger);
    background: var(--danger-soft);
  }

  .confirm-text {
    font-size: 0.74rem;
    font-weight: 700;
    color: var(--danger);
  }

  .prefs-footer {
    align-items: center;
    justify-content: space-between;
    padding-top: 12px;
    border-top: 1px solid var(--border);
    gap: 12px;
  }

  .prefs-summary {
    font-size: 0.78rem;
    color: var(--ink-muted);
  }

  @media (max-width: 540px) {
    :global(.prefs-tab) {
      white-space: nowrap;
      font-size: 0.77rem;
      padding: 7px 4px;
    }

    :global(.preset-chip) {
      flex-direction: column;
      gap: 1px;
      height: auto;
      padding: 6px 4px;
    }

    .num-row-3,
    .num-row-2 {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .num-row-3 > :last-child {
      grid-column: 1 / -1;
    }

    .pane-sound {
      grid-template-rows: auto auto;
    }

    .sound-head {
      flex-direction: column;
      gap: 2px;
    }

    .palette-hint {
      display: none;
    }

    .subj-stats {
      display: none;
    }

    .prefs-footer {
      flex-direction: column;
      align-items: stretch;
    }

    .prefs-summary {
      text-align: center;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .prefs-indicator {
      display: none;
    }

    :global(.prefs-tab[data-state="active"]) {
      background: var(--bg-elevated);
      box-shadow: var(--shadow-sm);
    }

    .prefs-pane,
    .prefs-pane[data-state="active"] {
      transform: none;
      transition: none;
    }
  }
</style>
