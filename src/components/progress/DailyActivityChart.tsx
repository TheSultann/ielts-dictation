"use client";

import { useMemo, useSyncExternalStore } from "react";
import { CalendarDays } from "lucide-react";
import { toLocalDateString, type LocalDailyStat } from "@/engine/storage";
import { cn } from "@/lib/utils";

export interface DailyActivityDay {
  statDate: string;
  dayLabel: string;
  shortDate: string;
  itemsSolved: number;
  minutesPracticed: number;
  isToday: boolean;
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const PLACEHOLDER_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const emptySubscribe = () => () => {};

function useClientTodayDate(): string | null {
  return useSyncExternalStore(
    emptySubscribe,
    () => toLocalDateString(new Date()),
    () => null
  );
}

export function buildSevenDayWindow(
  stats: readonly LocalDailyStat[],
  endDateStr: string = toLocalDateString(new Date())
): DailyActivityDay[] {
  const byDate = new Map<string, LocalDailyStat>();
  for (const row of stats) {
    byDate.set(row.statDate, row);
  }

  const parts = endDateStr.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const baseDate =
    Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(day)
      ? new Date(year, month - 1, day)
      : new Date();

  const todayNormalized = toLocalDateString(baseDate);
  const days: DailyActivityDay[] = [];

  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(
      baseDate.getFullYear(),
      baseDate.getMonth(),
      baseDate.getDate() - offset
    );
    const statDate = toLocalDateString(d);
    const matched = byDate.get(statDate);
    const weekday = WEEKDAY_SHORT[d.getDay()] ?? "Day";
    const shortDate = `${d.getMonth() + 1}/${d.getDate()}`;

    days.push({
      statDate,
      dayLabel: weekday,
      shortDate,
      itemsSolved: matched ? matched.itemsSolved : 0,
      minutesPracticed: matched ? matched.minutesPracticed : 0,
      isToday: statDate === todayNormalized,
    });
  }

  return days;
}

export interface DailyActivityChartProps {
  stats: readonly LocalDailyStat[];
}

export function DailyActivityChart({ stats }: DailyActivityChartProps) {
  const todayDate = useClientTodayDate();
  const days = useMemo(
    () => (todayDate === null ? [] : buildSevenDayWindow(stats, todayDate)),
    [stats, todayDate]
  );

  const weeklyTotals = useMemo(() => {
    let items = 0;
    let minutes = 0;
    let maxItems = 0;

    for (const day of days) {
      items += day.itemsSolved;
      minutes += day.minutesPracticed;
      if (day.itemsSolved > maxItems) {
        maxItems = day.itemsSolved;
      }
    }

    return {
      items,
      minutes,
      maxItems: Math.max(1, maxItems),
    };
  }, [days]);

  return (
    <section
      aria-labelledby="daily-activity-heading"
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-primary">
            <CalendarDays className="size-4" />
          </span>
          <div>
            <h2
              id="daily-activity-heading"
              className="font-heading text-base font-bold text-foreground"
            >
              7-Day Activity
            </h2>
            <p className="text-xs text-muted-foreground">
              Items solved across the past week
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground tabular-nums">
            {weeklyTotals.items} items
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {weeklyTotals.minutes} min
          </span>
        </div>
      </div>

      <div
        role="img"
        aria-label={`Weekly activity: ${weeklyTotals.items} items solved over the last 7 days`}
        className="grid grid-cols-7 items-end gap-2 pt-2 sm:gap-3"
      >
        {todayDate === null
          ? PLACEHOLDER_WEEKDAYS.map((weekday, idx) => (
              <div
                key={`placeholder-${idx}`}
                className="flex flex-col items-center gap-1.5"
              >
                <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                  0
                </span>

                <div className="flex h-28 w-full items-end justify-center rounded-lg bg-secondary/50 p-1">
                  <div
                    className="w-full max-w-[34px] rounded-md bg-border"
                    style={{ height: "4%" }}
                  />
                </div>

                <div className="flex flex-col items-center leading-tight">
                  <span className="text-xs font-medium text-muted-foreground">
                    {weekday}
                  </span>
                  <span className="text-[10px] tabular-nums text-muted-foreground">
                    --/--
                  </span>
                </div>
              </div>
            ))
          : days.map((day) => {
              const heightPct =
                day.itemsSolved > 0
                  ? Math.max(12, Math.round((day.itemsSolved / weeklyTotals.maxItems) * 100))
                  : 4;

              return (
                <div
                  key={day.statDate}
                  className="flex flex-col items-center gap-1.5"
                  title={`${day.statDate}: ${day.itemsSolved} items, ${day.minutesPracticed} min`}
                >
                  <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                    {day.itemsSolved}
                  </span>

                  <div className="flex h-28 w-full items-end justify-center rounded-lg bg-secondary/50 p-1">
                    <div
                      className={cn(
                        "w-full max-w-[34px] rounded-md transition-all duration-150",
                        day.itemsSolved > 0
                          ? day.isToday
                            ? "bg-primary"
                            : "bg-primary/65"
                          : "bg-border"
                      )}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>

                  <div className="flex flex-col items-center leading-tight">
                    <span
                      className={cn(
                        "text-xs font-medium",
                        day.isToday ? "text-primary font-semibold" : "text-foreground"
                      )}
                    >
                      {day.dayLabel}
                    </span>
                    <span className="text-[10px] tabular-nums text-muted-foreground">
                      {day.shortDate}
                    </span>
                  </div>
                </div>
              );
            })}
      </div>
    </section>
  );
}
