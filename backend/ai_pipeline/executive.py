"""The numbers behind the executive report, in plain code: the health score, the priority matrix and the facts the
written summary may describe. Nothing here calls a model.
"""

import hashlib
import json

HIGH = 6  # a 1-10 score of this or more counts as "high" (impact) or "easy" (ease)
HEALTHY = 75
WATCH = 50

QUADRANT_LABEL = {
    "quick_win": "Quick wins",
    "big_bet": "Big bets",
    "fill_in": "Fill-ins",
    "money_pit": "Money pits",
}

SUMMARY_PROMPT = """You summarise a product-discovery report for a busy stakeholder in 2-3 plain sentences.
You are given the results as JSON. Rules:
- Use ONLY numbers that appear in the JSON. Do not calculate new percentages, totals or ratios. Do not add outside facts.
- Say what the customers are saying most, how healthy the feedback looks (use the health score as given) and what is planned first.
- Name themes by their labels. Do not predict results or promise outcomes.
Reply with ONLY JSON: {"narrative": "<2-3 sentences>"}"""


def health_score(insights: list[dict]) -> dict:
    """100 minus the severity-weighted share of negative pain points, with the inputs so the page can show its working.

    Every insight counts once; a negative one counts severity/5 against the score (a severity-5 negative counts fully,
    a severity-1 negative a fifth). No insights means no score.
    """
    total = len(insights)
    negatives = [i for i in insights if i["sentiment"] == "negative"]
    weighted = sum(i["severity"] / 5 for i in negatives)
    if total == 0:
        return {"score": None, "label": None, "insights": 0, "negative": 0, "weighted_negative": 0.0}
    score = max(0, min(100, round(100 * (1 - weighted / total))))
    label = "Healthy" if score >= HEALTHY else "Needs attention" if score >= WATCH else "At risk"
    return {"score": score, "label": label, "insights": total, "negative": len(negatives), "weighted_negative": round(weighted, 1)}


def quadrant(impact: int, ease: int) -> str:
    """Where a card sits in the impact x ease matrix."""
    if impact >= HIGH:
        return "quick_win" if ease >= HIGH else "big_bet"
    return "fill_in" if ease >= HIGH else "money_pit"


def outcome(frequency: int, sources: int, total_insights: int) -> str:
    """What doing the work addresses, from counts alone (no projection of results)."""
    share = round(100 * frequency / total_insights) if total_insights else 0
    noun = "pain point" if frequency == 1 else "pain points"
    return f"Addresses {frequency} {noun} from {sources} {'source' if sources == 1 else 'sources'}, {share}% of everything customers raised."


def input_hash(facts: dict) -> str:
    """A fingerprint of what the summary is written from: the same facts give the same hash, so the summary is reused."""
    return hashlib.sha256(json.dumps(facts, sort_keys=True, default=str).encode()).hexdigest()


def markdown(report: dict) -> str:
    """The report as Markdown, for sending it to another tool (Notion). Same facts and wording as the page, nothing added."""
    health, numbers = report["health"], report["numbers"]
    lines = [f"# {report['campaign']}: executive report", ""]
    if health["score"] is None:
        lines.append("Product health: not scored yet, because there are no pain points or requests.")
    else:
        lines.append(f"**Product health: {health['score']} / 100 ({health['label']}).** {health['formula']} "
                     f"Here, {health['negative']} of {health['insights']} pain points and requests are negative, which weigh {health['weighted_negative']} against the score.")
    lines += ["", "## In numbers"]
    lines += [f"- {numbers['sources']} approved sources", f"- {numbers['insights']} pain points and requests", f"- {numbers['themes']} themes",
              f"- {numbers['critical']} critical (severity 4 or 5)", f"- {numbers['feature_requests']} feature requests", f"- {numbers['segments']} customer segments"]
    if report.get("summary"):
        lines += ["", "## Summary", report["summary"], "", "> Written by an AI model from the figures in this report. Any figure it states is checked against them."]
    if report["top_themes"]:
        lines += ["", "## What customers raise most"]
        for t in report["top_themes"]:
            lines.append(f"{t['label']}: impact {round(t['business_impact'])} / 100, {t['frequency']} {'mention' if t['frequency'] == 1 else 'mentions'}"
                         + (f" ({t['horizon'].title()})" if t.get("horizon") else ""))
            if t.get("recommendation"):
                lines.append(f"- Recommendation: {t['recommendation']}" + (f". {t['detail']}" if t.get("detail") else ""))
            confidence = f", confidence {t['confidence_score']} of 10" if t.get("confidence_score") is not None else ""
            lines.append(f"- Evidence: {t['quotes']} {'quote' if t['quotes'] == 1 else 'quotes'} from {t['sources']} {'source' if t['sources'] == 1 else 'sources'}{confidence}")
    if report.get("personas"):
        lines += ["", "## Who is affected", "Customer groups written up from this research, with their share of all pain points and requests."]
        for p in report["personas"]:
            noun = "pain point" if p["pain_points"] == 1 else "pain points"
            lines.append(f"- {p['name']} ({p['segment']}): {p['pain_points']} {noun}, {p['share']}%"
                         + (f". Frustrations: {'; '.join(p['frustrations'])}" if p.get("frustrations") else ""))
    if report["matrix"]:
        lines += ["", "## Priority matrix", "Each roadmap card by impact (I) and ease (E), both out of 10."]
        for key, label in QUADRANT_LABEL.items():
            lines.append(f"### {label}")
            items = [m for m in report["matrix"] if m["quadrant"] == key]
            lines += [f"- {m['title']} (I {m['impact_score']}, E {m['ease_score']})" for m in items] or ["- Nothing here."]
    if numbers["roadmap_items"]:
        lines += ["", "## Now, next, later", "What each card covers is counted from the evidence. It is not a forecast of results."]
        for horizon in ("now", "next", "later"):
            lines.append(f"### {horizon.title()}")
            lines += [f"- {p['title']}: {p['outcome']}" for p in report["plan"][horizon]] or ["- Nothing planned."]
    return "\n".join(lines) + "\n"
