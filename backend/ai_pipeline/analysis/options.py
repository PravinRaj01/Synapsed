"""Settings for one analysis run.

A plain run uses the server's defaults (config.py). The Laboratory builder can give a run its own, within bounds
that keep every combination sensible, so a user cannot make the clustering absurd or the run slow enough to be
cut off. Anything left out falls back to the default, so a run with no options behaves exactly as it always has.
"""

from dataclasses import dataclass

from pydantic import BaseModel, ConfigDict, Field

from app.core.config import Settings

MIN_JOIN, MAX_JOIN = 0.80, 0.97  # a pain point at or above this similarity joins its nearest theme
MIN_NEW, MAX_NEW = 0.60, 0.95  # below this similarity it starts a new theme
MIN_GAP = 0.02  # the two lines must be apart, or there is no grey zone for the agent (or the fallback) to settle
MAX_AGENT_STEPS = 6


class AnalysisOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    join_similarity: float | None = Field(None, ge=MIN_JOIN, le=MAX_JOIN)
    new_similarity: float | None = Field(None, ge=MIN_NEW, le=MAX_NEW)
    agent_max_steps: int | None = Field(None, ge=0, le=MAX_AGENT_STEPS)  # 0 switches the agent off: no model call in the grey zone
    batch_size: int | None = Field(None, ge=1, le=200)  # sources per request; the server's own limit also applies
    roadmap: bool = True  # False leaves the roadmap alone: themes and scores are updated, nothing is created or rewritten

    def resolve(self, settings: Settings) -> "ResolvedOptions":
        """Fill in the defaults and check the combination. Raises ValueError with a message safe to show."""
        join = self.join_similarity if self.join_similarity is not None else settings.cluster_join_similarity
        new = self.new_similarity if self.new_similarity is not None else settings.cluster_new_similarity
        if round(new, 4) > round(join - MIN_GAP, 4):  # rounded, so floating-point noise cannot decide a boundary case
            raise ValueError(f"The new-theme similarity ({new:.2f}) must be at least {MIN_GAP:.2f} below the join similarity ({join:.2f})")
        steps = self.agent_max_steps if self.agent_max_steps is not None else settings.cluster_agent_max_steps
        batch = self.batch_size if self.batch_size is not None else settings.analyze_batch_size
        if batch > settings.analyze_batch_size:
            raise ValueError(f"A request can analyse at most {settings.analyze_batch_size} sources")
        return ResolvedOptions(join_similarity=join, new_similarity=new, agent_max_steps=steps, batch_size=batch, roadmap=self.roadmap)


@dataclass(frozen=True)
class ResolvedOptions:
    join_similarity: float
    new_similarity: float
    agent_max_steps: int
    batch_size: int
    roadmap: bool

    def as_state(self) -> dict:
        return {"join_similarity": self.join_similarity, "new_similarity": self.new_similarity,
                "agent_max_steps": self.agent_max_steps, "roadmap": self.roadmap}
