"""Runs the real Malay model. Opt in with RUN_MODEL_TESTS=1: the first run downloads
about 140 MB from Hugging Face."""

import os

import pytest

from app.core.pii_shield import scrub_pii

pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_MODEL_TESTS") != "1", reason="set RUN_MODEL_TESTS=1 to run the real name models"
)

COLLOQUIAL = (
    "So, kami first of all, saya kenal-kenal saya. Saya Isha, manager untuk Foodie Aging New 12. "
    "So, saya menguruskan 15 slot kedai dekat sini. Lebih kurang 10 ke 25 kg dalam masa sehari. "
    "Okay, yang tu untuk food waste sahaja. Okay, faham."
)
STANDARD = (
    "Pertama sekali, saya Ahmad dari bahagian operasi. Kami menguruskan lima belas kedai di pusat "
    "beli-belah ini. Encik Lim dan Puan Siti Aminah akan datang minggu depan."
)


def test_the_compressed_model_finds_the_same_names_as_the_full_one(monkeypatch):
    """int8 must not change what is scrubbed, or compression would quietly leak names."""
    from app.core import name_models

    text = (STANDARD + " " + COLLOQUIAL + " Pengurus kami, Jeff Tan, minta Laya hantar laporan kepada Dr. Kumar.") * 3
    found = {}
    for flag in (False, True):
        name_models._malay.cache_clear()
        monkeypatch.setattr(name_models.get_settings(), "pii_malay_int8", flag)
        found[flag] = sorted({text[a:b] for a, b in name_models.malay_person_spans(text)})
    name_models._malay.cache_clear()
    assert found[True] == found[False] and found[True]


def test_malay_model_redacts_names_and_keeps_the_rest():
    for text, names, kept in (
        (COLLOQUIAL, ["Isha"], ["first of all", "manager", "kedai", "food waste", "Okay"]),
        (STANDARD, ["Ahmad", "Lim", "Siti", "Aminah"], ["Pertama sekali", "bahagian operasi", "kedai", "minggu depan"]),
    ):
        result = scrub_pii(text)
        assert result.engine == "malay-model", result.notice
        for name in names:
            assert name not in result.text
        for phrase in kept:
            assert phrase in result.text
