"""Embed the eval questions once (RETRIEVAL_QUERY) and cache them, so eval runs cost no API calls.

Run from backend/:  python ../evals/build_eval_embeddings.py
Texts already cached are not sent again. Follow-up questions also get their expanded form
(previous question + newline + question), which is what the portfolio method searches with.
"""

import gzip
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "backend"))
sys.path.insert(0, str(HERE))

from ai_pipeline.embedder import embed_texts  # noqa: E402
from app.demo import text_key  # noqa: E402
from metrics import expanded_query  # noqa: E402

QUESTIONS = HERE / "retrieval_questions.json"
CACHE = HERE / "query_embeddings.json.gz"
DECIMALS = 5


def load_questions() -> list[dict]:
    return json.loads(QUESTIONS.read_text(encoding="utf-8"))["questions"]


def wanted_texts(questions: list[dict]) -> list[str]:
    texts: list[str] = []
    for q in questions:
        texts.append(q["question"])
        expanded = expanded_query(q["question"], q.get("previous"))
        if expanded != q["question"]:
            texts.append(expanded)
    return list(dict.fromkeys(texts))


def load_cache() -> dict[str, list[float]]:
    if not CACHE.exists():
        return {}
    with gzip.open(CACHE, "rt", encoding="utf-8") as handle:
        return json.load(handle)


def main() -> int:
    texts = wanted_texts(load_questions())
    stored = load_cache()
    missing = [t for t in texts if text_key(t) not in stored]
    print(f"{len(texts)} texts, {len(missing)} to embed")
    if missing:
        for text, vector in zip(missing, embed_texts(missing, task_type="RETRIEVAL_QUERY")):
            stored[text_key(text)] = [round(x, DECIMALS) for x in vector]
    wanted = {text_key(t) for t in texts}
    kept = {key: vector for key, vector in stored.items() if key in wanted}
    with gzip.open(CACHE, "wt", encoding="utf-8") as handle:
        json.dump(kept, handle, separators=(",", ":"))
    print(f"wrote {len(kept)} vectors to {CACHE.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
