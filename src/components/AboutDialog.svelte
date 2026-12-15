<script lang="ts">
  import { onMount } from "svelte";
  import { cubicOut } from "svelte/easing";
  import { fade, scale } from "svelte/transition";
  import { Button, Dialog } from "bits-ui";
  import Icon from "./Icon.svelte";

  interface Props {
    open: boolean;
    onRequestOpenChange?: (next: boolean) => void;
    onOpenUrl: (url: string) => void;
  }

  let { open = $bindable(false), onRequestOpenChange, onOpenUrl }: Props = $props();

  let reducedMotion = $state(false);

  onMount(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion = mq.matches;
    const onMq = (e: MediaQueryListEvent) => (reducedMotion = e.matches);
    mq.addEventListener("change", onMq);
    return () => mq.removeEventListener("change", onMq);
  });

  function setDialogOpen(next: boolean) {
    if (onRequestOpenChange) {
      onRequestOpenChange(next);
    } else {
      open = next;
    }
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
            transition:fade={{ duration: reducedMotion ? 80 : 160, easing: cubicOut }}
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
              class="dialog-content about-dialog"
              transition:scale={{
                start: reducedMotion ? 1 : 0.97,
                opacity: 0,
                duration: reducedMotion ? 0 : 190,
                easing: cubicOut,
              }}
            >
              <div class="about-head">
                <div class="about-app">
                  <span class="about-app-mark">
                    <Icon name="lamp" size={19} />
                  </span>
                  <div class="about-app-meta">
                    <Dialog.Title class="dialog-title">Alcove</Dialog.Title>
                    <p class="about-app-sub">Offline desk timer, checklist &amp; local log</p>
                  </div>
                </div>
                <Dialog.Close class="btn-icon" aria-label="Close about dialog">
                  <Icon name="close" size={16} />
                </Dialog.Close>
              </div>

              <Dialog.Description class="sr-only">
                About Alcove and developer details for Abdullah Al-Siam (A.S.).
              </Dialog.Description>

              <section class="dev-card" aria-label="Developer details">
                <div class="dev-top">
                  <span class="dev-monogram" aria-hidden="true">A.S.</span>
                  <div class="dev-identity">
                    <div class="dev-name-row">
                      <h3 class="dev-name">Abdullah Al-Siam</h3>
                      <span class="dev-initials">(A.S.)</span>
                    </div>
                    <p class="dev-role">EEE Student &nbsp;·&nbsp; UIU</p>
                  </div>
                </div>

                <p class="dev-bio">
                  Currently studying Electrical &amp; Electronic Engineering at UIU. Passionate about coding, system design, and web development.
                </p>

                <div class="dev-tags" aria-label="Areas of interest">
                  <span class="dev-tag">Coding</span>
                  <span class="dev-tag">System design</span>
                  <span class="dev-tag">Web development</span>
                  <span class="dev-tag">EEE · UIU</span>
                </div>
              </section>

              <div class="meta-strip" aria-label="Application details">
                <div class="meta-cell">
                  <span class="meta-label">Stack</span>
                  <span class="meta-val">Bun · Svelte 5</span>
                </div>
                <div class="meta-cell">
                  <span class="meta-label">Storage</span>
                  <span class="meta-val">Local SQLite</span>
                </div>
                <div class="meta-cell">
                  <span class="meta-label">License</span>
                  <span class="meta-val">MIT License</span>
                </div>
              </div>

              <div class="about-footer">
                <div class="about-links">
                  <Button.Root
                    type="button"
                    class="btn-secondary about-link-btn"
                    onclick={() => onOpenUrl("https://github.com/Rhythm2310")}
                    aria-label="Open GitHub profile Rhythm2310"
                  >
                    <span>GitHub · @Rhythm2310</span>
                    <Icon name="external" size={13} />
                  </Button.Root>
                  <Button.Root
                    type="button"
                    class="btn-secondary about-link-btn"
                    onclick={() => onOpenUrl("https://github.com/Rhythm2310/Alcove")}
                    aria-label="Open Alcove repository on GitHub"
                  >
                    <span>Source repo</span>
                    <Icon name="external" size={13} />
                  </Button.Root>
                </div>

                <Dialog.Close class="btn-primary btn-primary-accent about-close-btn" type="button">
                  Close
                </Dialog.Close>
              </div>
            </div>
          </div>
        {/if}
      {/snippet}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.about-dialog) {
    width: min(468px, 100%);
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .about-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .about-app {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .about-app-mark {
    width: 38px;
    height: 38px;
    border-radius: var(--radius-md);
    background: var(--mode-soft);
    color: var(--mode-accent);
    border: 1px solid var(--border);
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  .about-app-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .about-app-sub {
    margin: 0;
    font-size: 0.82rem;
    color: var(--ink-muted);
  }

  .dev-card {
    padding: 16px;
    border-radius: var(--radius-md);
    background: var(--bg-shell);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .dev-top {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .dev-monogram {
    width: 40px;
    height: 40px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    color: var(--mode-accent);
    display: grid;
    place-items: center;
    font-size: 0.82rem;
    font-weight: 700;
    letter-spacing: 0.02em;
    flex-shrink: 0;
  }

  .dev-identity {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .dev-name-row {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 6px;
  }

  .dev-name {
    margin: 0;
    font-size: 0.98rem;
    font-weight: 700;
    color: var(--ink);
    letter-spacing: -0.01em;
  }

  .dev-initials {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--mode-accent);
  }

  .dev-role {
    margin: 0;
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--ink-secondary);
  }

  .dev-bio {
    margin: 0;
    font-size: 0.86rem;
    line-height: 1.52;
    color: var(--ink-secondary);
  }

  .dev-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .dev-tag {
    padding: 3px 9px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    font-size: 0.74rem;
    font-weight: 600;
    color: var(--ink-secondary);
  }

  .meta-strip {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .meta-cell {
    padding: 10px 11px;
    border-radius: var(--radius-sm);
    background: var(--bg-shell);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .meta-label {
    font-size: 0.7rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink-muted);
  }

  .meta-val {
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--ink);
  }

  .about-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding-top: 2px;
  }

  .about-links {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  :global(.about-link-btn) {
    height: 34px;
    padding: 0 11px;
    font-size: 0.8rem;
  }

  :global(.about-close-btn) {
    height: 34px;
    padding: 0 16px;
    font-size: 0.84rem;
  }

  @media (max-width: 520px) {
    .meta-strip {
      grid-template-columns: 1fr;
    }

    .about-footer {
      flex-direction: column;
      align-items: stretch;
    }

    .about-links {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
