<script lang="ts">
  import { onMount } from "svelte";
  import { cubicOut } from "svelte/easing";
  import { fade, fly, scale } from "svelte/transition";
  import { Button, Dialog, Input, Label, Select } from "bits-ui";
  import type { SubjectItem } from "../db";
  import { clipText } from "../timer";
  import Icon from "./Icon.svelte";

  interface Props {
    open: boolean;
    subjects: SubjectItem[];
    activeSubject: string;
    useViewTransition?: boolean;
    onRequestOpenChange?: (next: boolean) => void;
    onSubmit: (subject: string, minutes: number, note: string) => void;
  }

  let {
    open = $bindable(false),
    subjects,
    activeSubject,
    useViewTransition = false,
    onRequestOpenChange,
    onSubmit,
  }: Props = $props();

  function setDialogOpen(next: boolean) {
    if (onRequestOpenChange) {
      onRequestOpenChange(next);
    } else {
      open = next;
    }
  }

  let subject = $state("");
  let minutes = $state("30");
  let note = $state("");
  let submitting = $state(false);
  let reducedMotion = $state(false);

  onMount(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion = mq.matches;
    const onMq = (e: MediaQueryListEvent) => (reducedMotion = e.matches);
    mq.addEventListener("change", onMq);
    return () => mq.removeEventListener("change", onMq);
  });

  let parsedMinutes = $derived(Number(minutes));
  let minutesError = $derived.by(() => {
    if (minutes.trim() === "") return "Enter a duration between 1 and 720 minutes.";
    if (!Number.isFinite(parsedMinutes) || !Number.isInteger(parsedMinutes)) {
      return "Enter a whole number of minutes.";
    }
    if (parsedMinutes < 1 || parsedMinutes > 720) {
      return "Duration must be between 1 and 720 minutes.";
    }
    return "";
  });

  $effect(() => {
    if (open) {
      const validActive = subjects.some((s) => s.name === activeSubject)
        ? activeSubject
        : subjects[0]?.name || "General study";
      subject = validActive;
      minutes = "30";
      note = "";
      submitting = false;
    }
  });

  function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (minutesError || submitting) return;
    submitting = true;
    const safeSubject = subjects.some((s) => s.name === subject)
      ? subject
      : subjects[0]?.name || "General study";
    onSubmit(safeSubject, parsedMinutes, clipText(note, 140));
    setDialogOpen(false);
  }
</script>

<Dialog.Root bind:open={() => open, (next) => setDialogOpen(next)}>
  <Dialog.Portal>
    <Dialog.Overlay forceMount>
      {#snippet child({ props, open: isOpen })}
        {#if isOpen}
          <div
            {...props}
            class="dialog-overlay"
            transition:fade={{ duration: useViewTransition ? 0 : reducedMotion ? 90 : 170, easing: cubicOut }}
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
              class="dialog-content manual-dialog vt-manual-el"
              transition:scale={{
                start: useViewTransition || reducedMotion ? 1 : 0.97,
                opacity: useViewTransition ? 1 : 0,
                duration: useViewTransition || reducedMotion ? 0 : 200,
                easing: cubicOut,
              }}
            >
              <div class="dialog-head">
                <Dialog.Title class="dialog-title">Log study session</Dialog.Title>
                <Dialog.Close class="btn-icon" aria-label="Close dialog">
                  <Icon name="close" size={16} />
                </Dialog.Close>
              </div>
              <Dialog.Description class="dialog-desc">
                Record offline reading, problem sets, or review completed away from the timer.
              </Dialog.Description>

              <form class="manual-form" onsubmit={handleSubmit}>
                <div class="field">
                  <Label.Root class="field-label" for="manual-subj">Subject</Label.Root>
                  <Select.Root type="single" bind:value={subject}>
                    <Select.Trigger id="manual-subj" class="field-control select-trigger">
                      <span class="select-val" dir="auto">
                        <span
                          class="subj-dot"
                          style:background={subjects.find((s) => s.name === subject)?.color ?? "#9c581e"}
                        ></span>
                        <span class="select-val-text">{subject}</span>
                      </span>
                      <Icon name="chevron" size={14} />
                    </Select.Trigger>
                    <Select.Portal>
                      <Select.Content sideOffset={4} forceMount>
                        {#snippet child({ wrapperProps, props: sProps, open: sOpen })}
                          <div {...wrapperProps}>
                            {#if sOpen}
                              <div {...sProps} class="select-content" transition:fly={{ y: -4, duration: 140 }}>
                                <Select.Viewport>
                                  {#each subjects as item (item.id)}
                                    <Select.Item value={item.name} label={item.name} class="select-item">
                                      <span class="subj-dot" style:background={item.color}></span>
                                      <span dir="auto">{item.name}</span>
                                    </Select.Item>
                                  {/each}
                                </Select.Viewport>
                              </div>
                            {/if}
                          </div>
                        {/snippet}
                      </Select.Content>
                    </Select.Portal>
                  </Select.Root>
                </div>

                <div class="field">
                  <Label.Root class="field-label" for="manual-mins">Duration (minutes)</Label.Root>
                  <Input.Root
                    id="manual-mins"
                    type="number"
                    min="1"
                    max="720"
                    class="field-control tabular"
                    aria-invalid={Boolean(minutesError)}
                    aria-describedby={minutesError ? "manual-mins-err" : undefined}
                    bind:value={minutes}
                  />
                  {#if minutesError}
                    <p id="manual-mins-err" class="field-error" role="alert">{minutesError}</p>
                  {/if}
                </div>

                <div class="field">
                  <Label.Root class="field-label" for="manual-note">Topic or note</Label.Root>
                  <Input.Root
                    id="manual-note"
                    type="text"
                    maxlength={140}
                    dir="auto"
                    placeholder="Chapter, lecture, or exercise set"
                    class="field-control"
                    bind:value={note}
                  />
                </div>

                <div class="dialog-footer">
                  <Dialog.Close class="btn-ghost" type="button">Cancel</Dialog.Close>
                  <Button.Root
                    class="btn-primary btn-primary-accent"
                    type="submit"
                    disabled={Boolean(minutesError) || submitting}
                  >
                    Save session
                  </Button.Root>
                </div>
              </form>
            </div>
          </div>
        {/if}
      {/snippet}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  .manual-form {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  :global(.field-label) {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--ink-secondary);
  }

  :global(.select-trigger) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
  }

  .select-val {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .select-val-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
