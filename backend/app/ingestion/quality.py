"""How far a source can be trusted, as a 0-100 score with the reasons that lowered it.

Plain rules, no model: the score is only ever computed from facts already stored about the source, so the same
source always scores the same and every deduction can be explained to the person looking at it.
"""

from dataclasses import dataclass

DUPLICATE_THRESHOLD = 0.95  # mean-chunk-vector cosine similarity at which two sources are called near-copies
VERY_SHORT_CHARS = 300
SHORT_CHARS = 1000


@dataclass(frozen=True)
class Quality:
    score: int
    notes: list[str]


def source_quality(*, chars: int, pii_note: bool, duplicate: bool, analysed: bool, insights: int) -> Quality:
    """Start at 100 and take off for each thing that makes the source less useful as evidence."""
    score, notes = 100, []
    if chars < VERY_SHORT_CHARS:
        score -= 35
        notes.append("Very short: there is little to learn from")
    elif chars < SHORT_CHARS:
        score -= 15
        notes.append("Short: only a few sentences")
    if duplicate:
        score -= 30
        notes.append("Near-copy of another source")
    if analysed and insights == 0:
        score -= 20
        notes.append("Analysed, but no pain points were found in it")
    if pii_note:
        score -= 10
        notes.append("Names may remain: personal details could not be fully checked")
    return Quality(max(0, score), notes)
