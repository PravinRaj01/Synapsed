import pytest
from pydantic import ValidationError

from ai_pipeline.analysis.options import AnalysisOptions
from app.core.config import Settings

SERVER = Settings(cluster_join_similarity=0.90, cluster_new_similarity=0.81, cluster_agent_max_steps=4, analyze_batch_size=10)


def resolve(**given):
    return AnalysisOptions(**given).resolve(SERVER)


def test_a_run_with_no_options_uses_the_server_defaults():
    r = resolve()
    assert (r.join_similarity, r.new_similarity, r.agent_max_steps, r.batch_size, r.roadmap) == (0.90, 0.81, 4, 10, True)


def test_what_is_given_overrides_and_the_rest_stays_default():
    r = resolve(join_similarity=0.85, agent_max_steps=0, batch_size=3, roadmap=False)
    assert (r.join_similarity, r.new_similarity, r.agent_max_steps, r.batch_size, r.roadmap) == (0.85, 0.81, 0, 3, False)


@pytest.mark.parametrize("given", [
    {"join_similarity": 0.79}, {"join_similarity": 0.98}, {"new_similarity": 0.59}, {"new_similarity": 0.96},
    {"agent_max_steps": -1}, {"agent_max_steps": 7}, {"batch_size": 0}, {"batch_size": 201},
    {"roadmap": "maybe"}, {"unknown_setting": 1},
])
def test_values_outside_the_bounds_and_unknown_settings_are_refused(given):
    with pytest.raises(ValidationError):
        AnalysisOptions(**given)


def test_the_two_similarity_lines_must_leave_a_grey_zone_between_them():
    resolve(join_similarity=0.90, new_similarity=0.88)  # exactly 0.02 apart is allowed
    with pytest.raises(ValueError, match="at least 0.02 below"):
        resolve(join_similarity=0.90, new_similarity=0.89)
    with pytest.raises(ValueError, match="at least 0.02 below"):
        resolve(new_similarity=0.90)  # against the default join line
    with pytest.raises(ValueError, match="at least 0.02 below"):
        resolve(join_similarity=0.82)  # the default new line (0.81) is too close to a lower join line


def test_a_request_cannot_take_more_sources_than_the_server_allows():
    assert resolve(batch_size=10).batch_size == 10
    with pytest.raises(ValueError, match="at most 10"):
        resolve(batch_size=11)


def test_the_settings_a_run_carries_leave_out_the_batch_size_which_only_the_request_uses():
    assert set(resolve().as_state()) == {"join_similarity", "new_similarity", "agent_max_steps", "roadmap"}
