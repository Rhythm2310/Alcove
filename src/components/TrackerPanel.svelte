<script lang="ts">
  import { onDestroy } from "svelte";
  import { fade } from "svelte/transition";
  import { Button, Input, Meter, ScrollArea, Tabs } from "bits-ui";
  import type { AnalyticsInsights, DayTotal, StudySession, SubjectTotal } from "../db";
  import { formatDuration } from "../timer";
  import Icon from "./Icon.svelte";

  interface Props {
    view: "analytics" | "log";
    todaySeconds: number;
    todayBlockCount: number;
    weekSeconds: number;
    dailyGoalMin: number;
    streakDays: number;
    dailyDays: DayTotal[];
    subjectTotalsToday: SubjectTotal[];
    subjectTotalsWeek: SubjectTotal[];
    insights: AnalyticsInsights;
    sessions: StudySession[];
    onDeleteSession: (id: number) => void;
    onExportCsv: () => Promise<{ ok: boolean; message: string }>;
  }

  let {
    view,
    todaySeconds,
    todayBlockCount,
    weekSeconds,
    dailyGoalMin,
    streakDays,
    dailyDays,
    subjectTotalsToday,
    subjectTotalsWeek,
    insights,
    sessions,
    onDeleteSession,
    onExportCsv,
  }: Props = $props();

  let breakdownScope = $state<"today" | "week">("today");
  let hoveredDayIdx = $state<number | null>(null);
  let exporting = $state(false);
  let query = $state("");
  let exportResult = $state<{ ok: boolean; message: string } | null>(null);
  let confirmDeleteId = $state<number | null>(null);
  let confirmTimer: ReturnType<typeof setTimeout> | null = null;
  let exportTimer: ReturnType<typeof setTimeout> | null = null;

  let goalSeconds = $derived(Math.max(60, dailyGoalMin * 60));
  let goalFrac = $derived(Math.min(1, Math.max(0, todaySeconds / goalSeconds)));
  let goalPct = $derived(goalFrac * 100);

  let hoveredDay = $derived(
    hoveredDayIdx !== null ? dailyDays[hoveredDayIdx] ?? null : null,
  );

  let filteredSessions = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.subject.toLowerCase().includes(q) ||
        s.note.toLowerCase().includes(q),
    );
  });

  let chartMaxSeconds = $derived(
    Math.max(1800, goalSeconds, ...dailyDays.map((d) => d.seconds)),
  );

  let goalLineY = $derived(
    138 - Math.round((goalSeconds / chartMaxSeconds) * 108),
  );

  let weeklyAvgSeconds = $derived(Math.round(weekSeconds / 7));

  let activeBreakdown = $derived(
    breakdownScope === "today" ? subjectTotalsToday : subjectTotalsWeek,
  );
  let scopeTotalSeconds = $derived(
    breakdownScope === "today" ? todaySeconds : weekSeconds,
  );

  async function handleExport() {
    if (exporting) return;
    exporting = true;
    try {
      const res = await onExportCsv();
      exportResult = res;
      if (exportTimer) clearTimeout(exportTimer);
      exportTimer = setTimeout(() => {
        exportResult = null;
      }, 3800);
    } finally {
      exporting = false;
    }
  }

  onDestroy(() => {
    if (confirmTimer) clearTimeout(confirmTimer);
    if (exportTimer) clearTimeout(exportTimer);
  });

  function requestDeleteSession(id: number) {
    if (confirmDeleteId === id) {
      confirmDeleteId = null;
      if (confirmTimer) clearTimeout(confirmTimer);
      onDeleteSession(id);
      return;
    }
    confirmDeleteId = id;
    if (confirmTimer) clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => {
      confirmDeleteId = null;
    }, 3500);
  }

  function formatTimeOfDay(ms: number): string {
    return new Date(ms).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
  }

  function formatDayShort(ms: number): string {
    return new Date(ms).toLocaleDateString([], {
      month: "short",
      day: "numeric",
    });
  }

  function sharePct(seconds: number, total: number): number {
    if (total <= 0) return 0;
    return Math.min(100, Math.max(1, Math.round((seconds / total) * 100)));
  }
</script>

{#if view === "analytics"}
  <div class="tracker-shell">
    <div class="tracker-header">
      <div>
        <h2 class="page-title">Weekly Overview</h2>
        <p class="page-sub">Daily goal pacing, 7-day cadence, and subject share.</p>
      </div>
    </div>

    <section class="summary-strip" aria-label="Study summary">
      <div class="folio-pane goal-summary">
        <div class="goal-top">
          <div>
            <span class="summary-label">Daily goal</span>
            <div class="goal-readout tabular">
              <strong>{formatDuration(todaySeconds)}</strong>
              <span>of {formatDuration(goalSeconds)} ({Math.round(goalPct)}%)</span>
            </div>
            <p class="goal-status tabular">
              {#if todaySeconds >= goalSeconds}
                Goal complete{#if insights.todayGoalExcessSeconds >= 60} · +{formatDuration(insights.todayGoalExcessSeconds)} ahead{/if}
              {:else}
                {formatDuration(insights.todayGoalRemainingSeconds)} left to hit daily target
              {/if}
            </p>
          </div>
          <span class="streak-pill tabular" title="Consecutive days with study time">
            <Icon name="flame" size={14} />
            {streakDays}d streak
          </span>
        </div>
        <Meter.Root
          value={todaySeconds}
          max={goalSeconds}
          class="goal-track"
          aria-label="Daily study goal progress"
        >
          <div class="goal-fill" style:transform={`scaleX(${goalFrac})`}></div>
        </Meter.Root>
      </div>

      <div class="folio-pane metric-grid">
        <div class="stat-cell">
          <span class="summary-label">Blocks today</span>
          <strong class="stat-val tabular">{todayBlockCount}</strong>
          <span class="stat-sub tabular">
            {insights.avgBlockSeconds >= 60 ? `${formatDuration(insights.avgBlockSeconds)} avg block` : "25m default"}
          </span>
        </div>
        <div class="stat-cell">
          <span class="summary-label">Last 7 days</span>
          <strong class="stat-val tabular">{formatDuration(weekSeconds)}</strong>
          <span class="stat-sub tabular">{formatDuration(weeklyAvgSeconds)} / day avg</span>
        </div>
        <div class="stat-cell">
          <span class="summary-label">Goal cadence</span>
          <strong class="stat-val tabular">{insights.goalHitDays} / 7</strong>
          <span class="stat-sub tabular">{insights.activeDaysCount} active {insights.activeDaysCount === 1 ? "day" : "days"}</span>
        </div>
        <div class="stat-cell">
          <span class="summary-label">Peak focus</span>
          <strong class="stat-val tabular">
            {insights.bestDay ? formatDuration(insights.bestDay.seconds) : "—"}
          </strong>
          <span class="stat-sub tabular">
            {#if insights.topHourBucket}
              {insights.topHourBucket.label} · {insights.topHourBucket.sharePct}%
            {:else if insights.bestDay}
              Best: {insights.bestDay.label}
            {:else}
              Log blocks to see peak
            {/if}
          </span>
        </div>
      </div>
    </section>

    <div class="analytics-grid">
      <section class="folio-pane" aria-label="Seven-day study bar chart">
        <div class="pane-head">
          <h3 class="pane-title">7-day cadence</h3>
          <span class="pane-meta tabular">
            {#if hoveredDay}
              {hoveredDay.label} ({hoveredDay.dateKey.slice(5)}) · {formatDuration(hoveredDay.seconds)} · {Math.round((hoveredDay.seconds / goalSeconds) * 100)}% of goal
            {:else}
              Goal {formatDuration(goalSeconds)} · {insights.activeDaysCount}/7 active
            {/if}
          </span>
        </div>

        <div class="chart-wrap">
          <svg
            viewBox="0 0 420 178"
            class="week-svg"
            role="img"
            aria-label="Study time per day over the last 7 days"
            onmouseleave={() => (hoveredDayIdx = null)}
          >
            <line x1="8" y1="30" x2="412" y2="30" class="chart-grid" />
            <line x1="8" y1="84" x2="412" y2="84" class="chart-grid" />
            <line x1="8" y1="138" x2="412" y2="138" class="chart-baseline" />
            <line x1="8" y1={goalLineY} x2="412" y2={goalLineY} class="chart-goal" />
            <text x="10" y={Math.max(12, goalLineY - 5)} class="goal-line-label tabular">Goal</text>

            {#each dailyDays as day, idx}
              {@const barH = Math.max(4, Math.round((day.seconds / chartMaxSeconds) * 108))}
              {@const x = idx * 58 + 20}
              {@const y = 138 - barH}
              {@const isToday = idx === dailyDays.length - 1}
              {@const metGoal = day.seconds >= goalSeconds}
              <g
                class="chart-day-group"
                class:dimmed={hoveredDayIdx !== null && hoveredDayIdx !== idx}
                role="button"
                tabindex="0"
                aria-label={`${isToday ? "Today" : day.label}: ${formatDuration(day.seconds)}`}
                onmouseenter={() => (hoveredDayIdx = idx)}
                onfocus={() => (hoveredDayIdx = idx)}
                onblur={() => (hoveredDayIdx = null)}
                onkeydown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    hoveredDayIdx = hoveredDayIdx === idx ? null : idx;
                  }
                }}
              >
                <title>{day.dateKey}: {formatDuration(day.seconds)}</title>
                <rect x={x - 6} y="16" width="44" height="152" fill="transparent" />
                <rect
                  x={x}
                  y={y}
                  width="32"
                  height={barH}
                  rx="5"
                  class={`chart-bar-rect ${isToday ? "bar-today" : day.seconds > 0 ? "bar-active" : "bar-empty"}`}
                  style:--bar-idx={idx}
                />
                {#if metGoal}
                  <circle cx={x + 16} cy={y + 6} r="2.5" class="goal-hit-dot" style:--bar-idx={idx} />
                {/if}
                {#if day.seconds >= 60}
                  <text
                    x={x + 16}
                    y={Math.max(16, y - 7)}
                    text-anchor="middle"
                    class="bar-val tabular"
                    style:--bar-idx={idx}
                  >
                    {formatDuration(day.seconds)}
                  </text>
                {/if}
                <text x={x + 16} y="160" text-anchor="middle" class="bar-label" class:today={isToday}>
                  {isToday ? "Today" : day.label}
                </text>
              </g>
            {/each}
          </svg>
        </div>
      </section>

      <section class="folio-pane" aria-label="Study time by subject">
        <div class="pane-head">
          <h3 class="pane-title">By subject</h3>
          <Tabs.Root
            value={breakdownScope}
            onValueChange={(v) => (breakdownScope = v as "today" | "week")}
          >
            <Tabs.List class="scope-tabs" aria-label="Subject breakdown timeframe">
              <span
                class="scope-indicator"
                style:transform={`translate3d(${breakdownScope === "week" ? 100 : 0}%, 0, 0)`}
                aria-hidden="true"
              ></span>
              <Tabs.Trigger value="today" class="scope-tab">Today</Tabs.Trigger>
              <Tabs.Trigger value="week" class="scope-tab">7 days</Tabs.Trigger>
            </Tabs.List>
          </Tabs.Root>
        </div>

        {#if activeBreakdown.length === 0}
          <div class="empty-box">
            <p class="empty-copy">
              {breakdownScope === "today"
                ? "Complete a focus block or log a session to see today's subject share."
                : "No study sessions recorded in the past 7 days yet."}
            </p>
          </div>
        {:else}
          {#if activeBreakdown.length > 1}
            <div class="mix-bar" role="presentation" aria-hidden="true">
              {#each activeBreakdown as item (item.subject)}
                {@const flexPct = scopeTotalSeconds > 0 ? Math.max(2, (item.seconds / scopeTotalSeconds) * 100) : 0}
                <span
                  class="mix-seg"
                  style:width={`${flexPct}%`}
                  style:background={item.color}
                  title={`${item.subject}: ${formatDuration(item.seconds)}`}
                ></span>
              {/each}
            </div>
          {/if}
          <ul class="breakdown-list">
            {#each activeBreakdown as item (item.subject)}
              {@const pct = sharePct(item.seconds, scopeTotalSeconds)}
              <li class="breakdown-row">
                <div class="breakdown-head">
                  <span class="subj-name" title={item.subject}>
                    <span class="subj-dot" style:background={item.color}></span>
                    <span class="subj-name-text" dir="auto">{item.subject}</span>
                  </span>
                  <span class="subj-time tabular">{formatDuration(item.seconds)} · {pct}%</span>
                </div>
                <Meter.Root
                  value={pct}
                  max={100}
                  class="mini-track"
                  aria-label={`${item.subject} share`}
                >
                  <div
                    class="mini-fill"
                    style:transform={`scaleX(${pct / 100})`}
                    style:background={item.color}
                  ></div>
                </Meter.Root>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    </div>
  </div>
{:else}
  <div class="tracker-shell log-shell">
    <div class="tracker-header">
      <div>
        <h2 class="page-title">Session Log</h2>
        <p class="page-sub tabular">
          {#if query.trim()}
            Showing {filteredSessions.length} of {sessions.length} {sessions.length === 1 ? "session" : "sessions"} stored locally on this device.
          {:else}
            {sessions.length} recorded {sessions.length === 1 ? "session" : "sessions"} stored locally on this device.
          {/if}
        </p>
      </div>
      <div class="header-actions">
        <Button.Root class="btn-secondary" onclick={handleExport} disabled={exporting || sessions.length === 0}>
          <Icon name="download" size={15} />
          {exporting ? "Exporting..." : "Export CSV"}
        </Button.Root>
      </div>
    </div>

    <div class="log-toolbar">
      <div class="search-wrap">
        <Icon name="search" size={15} />
        <Input.Root
          type="text"
          dir="auto"
          class="search-input"
          placeholder="Filter by subject or topic note..."
          bind:value={query}
          aria-label="Filter study log"
          onkeydown={(e) => {
            if (e.key === "Escape" && query) {
              e.preventDefault();
              query = "";
            }
          }}
        />
        {#if query}
          <Button.Root
            type="button"
            class="btn-icon search-clear"
            onclick={() => (query = "")}
            aria-label="Clear log filter"
          >
            <Icon name="close" size={13} />
          </Button.Root>
        {/if}
      </div>
      {#if exportResult}
        <p
          class="export-note"
          class:error={!exportResult.ok}
          transition:fade={{ duration: 140 }}
          role={exportResult.ok ? "status" : "alert"}
        >
          {exportResult.message}
        </p>
      {/if}
    </div>

    <div class="folio-pane log-table-pane">
      {#if filteredSessions.length === 0}
        <div class="empty-box">
          <p class="empty-copy">
            {sessions.length === 0
              ? "No study blocks recorded yet. Completed focus intervals appear here automatically."
              : `No sessions matched "${query.trim()}".`}
          </p>
          {#if sessions.length > 0 && query.trim()}
            <Button.Root class="btn-secondary clear-filter-btn" onclick={() => (query = "")}>
              Clear filter
            </Button.Root>
          {/if}
        </div>
      {:else}
        <div class="log-head-row" aria-hidden="true">
          <span>Subject</span>
          <span>Topic / Note</span>
          <span>Date &amp; Time</span>
          <span class="col-right">Duration</span>
          <span></span>
        </div>
        <ScrollArea.Root class="scroll-root log-scroll">
          <ScrollArea.Viewport class="scroll-viewport">
            <ul class="log-list">
              {#each filteredSessions as item (item.id)}
                <li class="log-row">
                  <span class="log-subj-cell">
                    <span class="subj-dot" style:background={item.color}></span>
                    <span class="log-subject" dir="auto" title={item.subject}>{item.subject}</span>
                  </span>
                  <span class="log-note" dir="auto" title={item.note || undefined}>
                    {item.note || "—"}
                  </span>
                  <span class="log-date tabular">
                    {formatDayShort(item.endedAt)} · {formatTimeOfDay(item.endedAt)}
                  </span>
                  <span class="log-duration tabular">{formatDuration(item.seconds)}</span>
                  <Button.Root
                    class={confirmDeleteId === item.id ? "btn-confirm-del" : "btn-icon danger row-del"}
                    onclick={() => requestDeleteSession(item.id)}
                    aria-label={confirmDeleteId === item.id
                      ? `Confirm remove ${item.subject} session`
                      : `Remove ${item.subject} session`}
                  >
                    {#if confirmDeleteId === item.id}
                      <span>Remove?</span>
                    {:else}
                      <Icon name="close" size={14} />
                    {/if}
                  </Button.Root>
                </li>
              {/each}
            </ul>
          </ScrollArea.Viewport>
          <ScrollArea.Scrollbar orientation="vertical" class="scrollbar">
            <ScrollArea.Thumb class="scroll-thumb" />
          </ScrollArea.Scrollbar>
        </ScrollArea.Root>
      {/if}
    </div>
  </div>
{/if}

<style>
  .tracker-shell {
    width: 100%;
    max-width: 960px;
    margin: 0 auto;
    padding: 28px 32px 32px;
    display: flex;
    flex-direction: column;
    gap: 20px;
    height: 100%;
    min-height: 0;
    flex-shrink: 0;
  }

  .tracker-header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }

  .page-title {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink);
  }

  .page-sub {
    margin: 2px 0 0;
    font-size: 0.85rem;
    color: var(--ink-muted);
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .summary-strip {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
    gap: 16px;
  }

  .goal-summary {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 12px;
  }

  .goal-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .summary-label {
    display: block;
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--ink-muted);
  }

  .goal-readout {
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin-top: 2px;
    font-size: 0.86rem;
    color: var(--ink-secondary);
  }

  .goal-readout strong {
    font-size: 1.3rem;
    font-weight: 700;
    color: var(--ink);
  }

  .goal-status {
    margin: 4px 0 0;
    font-size: 0.78rem;
    color: var(--ink-muted);
  }

  .streak-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--bg-elevated);
    color: var(--mode-accent);
    font-size: 0.78rem;
    font-weight: 700;
  }

  :global(.goal-track) {
    height: 6px;
    width: 100%;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
    transition: background-color var(--color-dur) var(--ease-out);
  }

  .goal-fill {
    width: 100%;
    height: 100%;
    border-radius: 999px;
    background: var(--break-accent);
    transform-origin: left;
    transition: transform var(--motion-dur) var(--ease-out), background-color var(--color-dur) var(--ease-out);
  }

  .folio-pane.metric-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .stat-cell {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 9px 11px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
  }

  .stat-val {
    font-size: 1.12rem;
    font-weight: 700;
    color: var(--ink);
    line-height: 1.25;
  }

  .stat-sub {
    font-size: 0.73rem;
    color: var(--ink-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .analytics-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
    gap: 16px;
    min-height: 0;
    flex: 1;
  }

  .folio-pane {
    background: var(--bg-shell);
    border-radius: var(--radius-lg);
    padding: 18px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-height: 0;
  }

  .pane-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .pane-title {
    margin: 0;
    font-size: 0.95rem;
    font-weight: 700;
    color: var(--ink);
  }

  .pane-meta {
    font-size: 0.78rem;
    color: var(--ink-muted);
  }

  .chart-wrap {
    flex: 1;
    display: flex;
    align-items: center;
  }

  .week-svg {
    width: 100%;
    height: auto;
    display: block;
  }

  .chart-grid {
    stroke: var(--border);
    stroke-width: 1;
    stroke-dasharray: 3 4;
  }

  .chart-baseline {
    stroke: var(--border-strong);
    stroke-width: 1;
  }

  .chart-goal {
    stroke: var(--break-accent);
    stroke-width: 1.25;
    stroke-dasharray: 5 4;
    opacity: 0.85;
  }

  .goal-line-label {
    fill: var(--break-accent);
    font-size: 9.5px;
    font-weight: 700;
    opacity: 0.9;
  }

  .chart-day-group {
    cursor: pointer;
    transition: opacity 150ms var(--ease-out);
    outline: none;
  }

  .chart-day-group.dimmed {
    opacity: 0.42;
  }

  .goal-hit-dot {
    fill: var(--bg-elevated);
    animation: barLabelFade 220ms var(--ease-out) calc(220ms + var(--bar-idx, 0) * 32ms) both;
  }

  .chart-bar-rect {
    transform-box: fill-box;
    transform-origin: center bottom;
    animation: barSpringRise 420ms var(--ease-spring) calc(var(--bar-idx, 0) * 34ms) both;
    transition: fill var(--color-dur) var(--ease-out);
  }

  @keyframes barSpringRise {
    from {
      opacity: 0.35;
      transform: scaleY(0);
    }
    to {
      opacity: 1;
      transform: scaleY(1);
    }
  }

  @keyframes barLabelFade {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .bar-today {
    fill: var(--focus-accent);
  }

  .bar-active {
    fill: var(--break-accent);
  }

  .bar-empty {
    fill: var(--bg-subtle);
  }

  .bar-val {
    fill: var(--ink-secondary);
    font-size: 11px;
    font-weight: 600;
    animation: barLabelFade 240ms var(--ease-out) calc(160ms + var(--bar-idx, 0) * 34ms) both;
  }

  .bar-label {
    fill: var(--ink-muted);
    font-size: 11.5px;
    font-weight: 500;
  }

  .bar-label.today {
    fill: var(--ink);
    font-weight: 700;
  }

  :global(.scope-tabs) {
    position: relative;
    display: inline-grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: 3px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  .scope-indicator {
    position: absolute;
    top: 3px;
    bottom: 3px;
    left: 3px;
    width: calc((100% - 6px) / 2);
    border-radius: 4px;
    background: var(--bg-elevated);
    box-shadow: var(--shadow-sm);
    transition:
      transform var(--motion-dur) var(--ease-out),
      background-color var(--color-dur) var(--ease-out),
      box-shadow var(--color-dur) var(--ease-out);
    pointer-events: none;
  }

  :global(.scope-tab) {
    position: relative;
    z-index: 1;
    border: 0;
    background: transparent;
    color: var(--ink-secondary);
    font-size: 0.76rem;
    font-weight: 600;
    padding: 4px 10px;
    border-radius: 4px;
    cursor: pointer;
    transition: color var(--color-dur) var(--ease-out);
  }

  :global(.scope-tab[data-state="active"]) {
    color: var(--ink);
  }

  .mix-bar {
    display: flex;
    height: 7px;
    width: 100%;
    border-radius: 999px;
    overflow: hidden;
    gap: 2px;
    background: var(--bg-elevated);
  }

  .mix-seg {
    height: 100%;
    border-radius: 999px;
    transition: width var(--motion-dur) var(--ease-out);
  }

  .breakdown-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--border) transparent;
  }

  .breakdown-row {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .breakdown-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 0.84rem;
  }

  .subj-name {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-weight: 600;
    color: var(--ink);
  }

  .subj-name-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .subj-time {
    flex-shrink: 0;
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--ink-secondary);
  }

  :global(.mini-track) {
    height: 6px;
    width: 100%;
    border-radius: 999px;
    background: var(--bg-elevated);
    overflow: hidden;
    transition: background-color var(--color-dur) var(--ease-out);
  }

  .mini-fill {
    width: 100%;
    height: 100%;
    border-radius: 999px;
    transform-origin: left;
    transition: transform 340ms var(--ease-spring), background-color var(--color-dur) var(--ease-out);
  }

  .empty-box {
    flex: 1;
    padding: 28px 16px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
  }

  .empty-copy {
    margin: 0;
    font-size: 0.86rem;
    color: var(--ink-muted);
  }

  /* Session Log */
  .log-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .search-wrap {
    position: relative;
    flex: 1 1 280px;
    max-width: 420px;
    display: flex;
    align-items: center;
    color: var(--ink-muted);
  }

  .search-wrap :global(svg) {
    position: absolute;
    left: 12px;
    pointer-events: none;
  }

  :global(.search-input) {
    width: 100%;
    height: 38px;
    padding: 0 34px 0 36px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    color: var(--ink);
    font-size: 0.86rem;
  }

  :global(.search-clear) {
    position: absolute;
    right: 5px;
    width: 26px;
    height: 26px;
  }

  :global(.search-clear svg) {
    position: static;
  }

  :global(.search-input::placeholder) {
    color: var(--ink-muted);
  }

  :global(.search-input:focus:not(:focus-visible)) {
    outline: none;
  }

  :global(.search-input:focus) {
    border-color: var(--mode-accent);
  }

  .export-note {
    margin: 0;
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--break-accent);
  }

  .export-note.error {
    color: var(--danger);
  }

  .log-table-pane {
    flex: 1;
    min-height: 0;
    padding: 12px 16px;
    gap: 6px;
  }

  .log-head-row {
    display: grid;
    grid-template-columns: 170px minmax(0, 1fr) 150px 76px auto;
    gap: 12px;
    padding: 6px 10px 10px;
    font-size: 0.75rem;
    font-weight: 700;
    color: var(--ink-muted);
    border-bottom: 1px solid var(--border);
  }

  .col-right {
    text-align: right;
  }

  :global(.log-scroll) {
    flex: 1;
    min-height: 160px;
  }

  .log-list {
    list-style: none;
    margin: 0;
    padding: 4px 0 0;
    display: flex;
    flex-direction: column;
  }

  .log-row {
    display: grid;
    grid-template-columns: 170px minmax(0, 1fr) 150px 76px auto;
    gap: 12px;
    align-items: center;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    font-size: 0.86rem;
    transition: background-color 140ms var(--ease-out);
  }

  .log-row:hover {
    background: var(--bg-elevated);
  }

  .log-subj-cell {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .log-subject {
    font-weight: 600;
    color: var(--ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .log-note {
    color: var(--ink-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .log-date {
    font-size: 0.8rem;
    color: var(--ink-muted);
    white-space: nowrap;
  }

  .log-duration {
    text-align: right;
    font-weight: 700;
    color: var(--ink);
  }

  :global(.row-del) {
    width: 28px;
    height: 28px;
    opacity: 0.65;
  }

  .log-row:hover :global(.row-del),
  :global(.row-del:focus-visible) {
    opacity: 1;
  }

  :global(.btn-confirm-del) {
    height: 28px;
    padding: 0 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--danger);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 0.74rem;
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
  }

  @media (max-width: 820px) {
    :global(.search-input) {
      font-size: 1rem;
    }

    .tracker-shell {
      padding: 20px 18px 28px;
      height: auto;
    }

    .summary-strip,
    .analytics-grid {
      grid-template-columns: 1fr;
    }

    .log-head-row {
      display: none;
    }

    .log-row {
      grid-template-columns: 1fr auto auto;
      grid-template-areas:
        "subj dur del"
        "note date del";
      gap: 4px 10px;
    }

    .log-subj-cell {
      grid-area: subj;
    }

    .log-note {
      grid-area: note;
      font-size: 0.8rem;
    }

    .log-date {
      grid-area: date;
      font-size: 0.76rem;
    }

    .log-duration {
      grid-area: dur;
    }

    :global(.row-del),
    :global(.btn-confirm-del) {
      grid-area: del;
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .scope-indicator {
      display: none;
    }

    :global(.scope-tab[data-state="active"]) {
      background: var(--bg-elevated);
      box-shadow: var(--shadow-sm);
    }

    .chart-bar-rect,
    .bar-val,
    .goal-hit-dot {
      animation: none;
    }
  }
</style>
