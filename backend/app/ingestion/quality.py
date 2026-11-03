"""How far a source can be trusted, as a 0-100 score with the reasons that lowered it.

Plain rules, no model: the score is only ever computed from facts already stored about the source, so the same
source always scores the same and every deduction can be explained to the person looking at it.
"""

from dataclasses import dataclass

# Two sources are near-copies when most of the passages of one have a twin in the other. Their mean vectors alone are not enough: two long interviews on
# one topic have almost the same mean without sharing a sentence. So the mean only picks candidates, and the passages decide.
CANDIDATE_MEAN_SIMILARITY = 0.90  # cosine of the mean chunk vectors at which a source is looked at more closely
PASSAGE_MATCH_SIMILARITY = 0.97  # cosine of two passages at which one is the other's twin (a few words changed still is)
COPIED_SHARE = 0.80  # the share of a source's passages that must have a twin
MAX_CANDIDATES = 3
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
