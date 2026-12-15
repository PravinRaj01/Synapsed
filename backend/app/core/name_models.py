"""Local name detector for Malay text (it runs on our server, so raw text never
leaves it before scrubbing). The model loads lazily on first use and is cached.

- Malay/Indonesian: mesolitica/ner-t5-small-standard-bahasa-cased, a small token classifier.
  It was trained on standard written Malay, so colloquial speech may be missed, and its
  "person" tag also catches some food words ("nasi lemak").

It detects names only; the callers keep a review notice on its results. Tamil is future work.
"""

import re
import sys
import threading
from contextlib import contextmanager
from functools import lru_cache
from typing import Callable, Iterator

from app.core.config import get_settings

# Malaya's tag order is OTHER, law, location, organization, person, quantity, time, event.
# The model's config only has LABEL_0..LABEL_7; id 4 = person was verified on real text.
MALAY_PERSON_LABEL_ID = 4
MALAY_LANGUAGES = {"ms", "id"}  # langdetect answers "id" for most Malay
MALAY_WINDOW_WORDS = 120

Span = tuple[int, int]
_WORD = re.compile(r"\S+")
_EDGE_PUNCT = ".,;:!?()[]{}\"'“”‘’…"

_TORCH_MODULES = ("torch", "transformers")
_import_lock = threading.Lock()  # held while torch is hidden, and while this module imports it


@contextmanager
def without_torch():
    """Make `import torch` and `import transformers` fail inside the block, unless they are already loaded.

    Presidio imports both for optional recognizers we never use (about 3.5 s of CPU on every new instance) and copes
    when they are missing. The lock keeps a Malay model that loads at the same moment from seeing them hidden.
    """
    with _import_lock:
        hidden = [name for name in _TORCH_MODULES if name not in sys.modules]
        for name in hidden:
            sys.modules[name] = None  # type: ignore[assignment]  # None makes the import raise ImportError
        try:
            yield
        finally:
            for name in hidden:
                if name in sys.modules and sys.modules[name] is None:
                    del sys.modules[name]


@lru_cache
def _malay():
    import warnings

    with _import_lock:
        import torch
        from transformers import AutoModelForTokenClassification, AutoTokenizer

    # One thread: the server has one vCPU, and the host bills the CPU time of every thread, so spreading a small
    # model over many cores multiplies the bill (measured: 2.4 s vs 0.25 s of CPU for the same 4 KB of text).
    torch.set_num_threads(1)
    settings = get_settings()
    name = settings.pii_malay_model
    model = AutoModelForTokenClassification.from_pretrained(name).eval()
    if settings.pii_malay_int8:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")  # torch warns that this call moved to another library; it still works
            model = torch.quantization.quantize_dynamic(model, {torch.nn.Linear}, dtype=torch.qint8)
    return AutoTokenizer.from_pretrained(name), model


def _trim(text: str, start: int, end: int) -> Span | None:
    """Drop punctuation at both edges of a span; None if nothing is left."""
    while start < end and text[start] in _EDGE_PUNCT:
        start += 1
    while end > start and text[end - 1] in _EDGE_PUNCT:
        end -= 1
    return (start, end) if end > start else None


def merge_spans(text: str, spans: list[Span]) -> list[Span]:
    """Trim punctuation, then join spans that overlap or are separated only by spaces or a comma, so "Encik Lim" or
    "Siti Aminah" becomes a single name. Never across a line break: two lines are two rows or two turns (issue #331)."""
    trimmed = sorted(s for s in (_trim(text, a, b) for a, b in spans) if s)
    merged: list[Span] = []
    for start, end in trimmed:
        gap = text[merged[-1][1] : start] if merged else ""
        if merged and "\n" not in gap and not gap.strip(" \t\r,"):
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def redact_spans(text: str, spans: list[Span], token: str = "<PERSON>") -> tuple[str, int]:
    """Replace each span with a token. Returns the new text and how many spans were replaced."""
    for start, end in sorted(spans, reverse=True):
        text = text[:start] + token + text[end:]
    return text, len(spans)


def malay_person_spans(text: str) -> list[Span]:
    tokenizer, model = _malay()
    import torch  # after _malay(), which imports it under the lock

    words = [(m.start(), m.end()) for m in _WORD.finditer(text)]
    flagged: list[Span] = []
    for first in range(0, len(words), MALAY_WINDOW_WORDS):
        window = words[first : first + MALAY_WINDOW_WORDS]
        encoded = tokenizer(
            [text[s:e] for s, e in window], is_split_into_words=True, return_tensors="pt",
            truncation=True, max_length=512,
        )
        with torch.no_grad():
            labels = model(**encoded).logits[0].argmax(-1).tolist()
        seen: set[int] = set()
        for index, word_id in enumerate(encoded.word_ids()):
            if word_id is None or word_id in seen:
                continue
            seen.add(word_id)  # a word's label comes from its first sub-word
            if labels[index] == MALAY_PERSON_LABEL_ID:
                flagged.append(window[word_id])
    return merge_spans(text, flagged)


def detector_for(language: str | None) -> tuple[str, Callable[[str], list[Span]]] | None:
    """(label, function) for a language, or None when it has no model or the model is disabled."""
    settings = get_settings()
    if language in MALAY_LANGUAGES and settings.pii_malay_model:
        return "Malay", malay_person_spans
    return None


def warm_up() -> None:
    """Load the Malay model now, so the first upload does not wait for it."""
    found = detector_for("ms")
    if found:
        found[1]("Ahmad")
