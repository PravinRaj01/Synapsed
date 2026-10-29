"""Things that changed lately: themes that are suddenly mentioned much more, appeared for the first time, or got more severe.

Plain arithmetic on counts, no model. A theme's last 7 days are compared with its usual 7 days: the average of the
earlier weeks the campaign has data for. With less than two earlier weeks of history there is nothing to call
"usual", so nothing is flagged (the dashboard says so rather than guessing).
"""

from dataclasses import dataclass

MIN_MENTIONS = 3  # fewer than this in a week is noise, not a change
SPIKE_RATIO = 1.5  # this week against the usual week
SEVERITY_JUMP = 1.0  # points of average severity (1-5) above the usual
MAX_FLAGS = 5
MIN_HISTORY_WEEKS = 2
MAX_HISTORY_WEEKS = 4


@dataclass(frozen=True)
class ThemeWeeks:
    """One theme's counts per 7-day window, window 0 being the last 7 days, window 1 the 7 days before that, and so on."""

    theme_id: str
    label: str
    counts: dict[int, int]
    severity_sums: dict[int, float]


def history_weeks(days_of_data: float) -> int:
    """How many whole earlier weeks there are to compare with (the current week is not one of them)."""
    return max(0, min(MAX_HISTORY_WEEKS, int(days_of_data // 7) - 1 + (1 if days_of_data % 7 else 0)))


def _usual(values: list[float]) -> float:
    return sum(values) / len(values) if values else 0.0


def find(themes: list[ThemeWeeks], days_of_data: float) -> list[dict]:
    """The notable changes, strongest first, each with a plain-words reason."""
    weeks = history_weeks(days_of_data)
    if weeks < MIN_HISTORY_WEEKS:
        return []
    found: list[tuple[float, dict]] = []
    for t in themes:
        now = t.counts.get(0, 0)
        if now < MIN_MENTIONS:
            continue
        before = [t.counts.get(w, 0) for w in range(1, weeks + 1)]
        usual = _usual(before)
        sev_now = t.severity_sums.get(0, 0.0) / now
        base = {"theme_id": t.theme_id, "label": t.label, "current": now, "usual": round(usual, 1)}
        if usual == 0:
            found.append((float(now), {**base, "kind": "new", "message": f"{t.label} is new: {now} mentions in the last 7 days and none before."}))
            continue
        if now >= SPIKE_RATIO * usual:
            found.append((now / usual, {**base, "kind": "spike", "message": f"{t.label} is up: {now} mentions in the last 7 days against about {round(usual, 1):g} in a usual week."}))
            continue
        earlier_count = sum(before)
        earlier_sev = sum(t.severity_sums.get(w, 0.0) for w in range(1, weeks + 1)) / earlier_count if earlier_count else sev_now
        if sev_now - earlier_sev >= SEVERITY_JUMP:
            found.append((sev_now - earlier_sev, {**base, "kind": "severity", "message": f"{t.label} is getting more severe: average {sev_now:.1f} out of 5 this week against {earlier_sev:.1f} before."}))
    found.sort(key=lambda f: -f[0])
    return [flag for _, flag in found[:MAX_FLAGS]]
