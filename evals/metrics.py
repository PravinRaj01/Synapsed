"""Scoring for the retrieval eval. Pure functions, no database or API."""

from dataclasses import dataclass, field

SHORT_MESSAGE_CHARS = 40  # the portfolio borrows the previous question for messages shorter than this
KS = (1, 3, 6, 8)


def expanded_query(question: str, previous: str | None) -> str:
    """The portfolio's _retrieval_query: a short follow-up borrows the previous user question."""
    if len(question) >= SHORT_MESSAGE_CHARS or not previous:
        return question
    return f"{previous}\n{question}".strip()


@dataclass
class Outcome:
    rank: int | None  # 1-based position of the first expected source, None when absent
    returned: int

    def hit(self, k: int) -> bool:
        return self.rank is not None and self.rank <= k

    @property
    def reciprocal_rank(self) -> float:
        return 1 / self.rank if self.rank else 0.0


def outcome(expected: list[str], returned_keys: list[str]) -> Outcome:
    """Rank of the first returned source that is in `expected` (sources repeat only if a source has many chunks)."""
    wanted = set(expected)
    for position, key in enumerate(returned_keys, start=1):
        if key in wanted:
            return Outcome(position, len(returned_keys))
    return Outcome(None, len(returned_keys))


@dataclass
class Summary:
    items: int = 0
    hits: dict[int, int] = field(default_factory=lambda: {k: 0 for k in KS})
    rr_total: float = 0.0

    def add(self, o: Outcome) -> None:
        self.items += 1
        for k in KS:
            self.hits[k] += o.hit(k)
        self.rr_total += o.reciprocal_rank

    def rate(self, k: int) -> float | None:
        return self.hits[k] / self.items if self.items else None

    @property
    def mrr(self) -> float | None:
        return self.rr_total / self.items if self.items else None


def pct(value: float | None) -> str:
    return "   - " if value is None else f"{value:5.0%}"


def negative_summary(returned_counts: list[int], top_scores: list[float | None]) -> dict:
    """For questions with no answer: how often a method returns nothing (good) and how high its best score is."""
    empty = sum(1 for n in returned_counts if n == 0)
    scores = [s for s in top_scores if s is not None]
    return {"items": len(returned_counts), "returned_nothing": empty,
            "mean_top_similarity": (sum(scores) / len(scores)) if scores else None}
