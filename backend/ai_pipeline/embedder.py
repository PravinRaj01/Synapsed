"""Embeddings with Google gemini-embedding-001, truncated to 768 dimensions.

Truncated embeddings are not unit length, so every vector is L2-normalised; the
pgvector cosine search then behaves consistently.

A workspace using its own model (ai_pipeline.own_model) embeds through its endpoint's OpenAI-style /embeddings
instead, and must return the same 768 dimensions: the vector columns have one fixed size.
"""

import math
from functools import lru_cache

from google import genai
from google.genai import errors, types
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential

from ai_pipeline import own_model
from app.core.config import get_settings

DIMENSIONS = 768
BATCH_SIZE = 50


@lru_cache
def _client() -> genai.Client:
    key = get_settings().google_api_key
    if not key:
        raise RuntimeError("GOOGLE_API_KEY is not set")
    return genai.Client(api_key=key)


def _retryable(exc: BaseException) -> bool:
    return isinstance(exc, errors.APIError) and (exc.code == 429 or (exc.code or 0) >= 500)


def normalize(vector: list[float]) -> list[float]:
    norm = math.sqrt(sum(x * x for x in vector))
    return [x / norm for x in vector] if norm else vector


@retry(
    retry=retry_if_exception(_retryable),
    stop=stop_after_attempt(4),
    wait=wait_exponential(multiplier=2, max=30),
    reraise=True,
)
def _embed_batch(texts: list[str], task_type: str) -> list[list[float]]:
    response = _client().models.embed_content(
        model=get_settings().gemini_embed_model,
        contents=texts,
        config=types.EmbedContentConfig(output_dimensionality=DIMENSIONS, task_type=task_type),
    )
    return [normalize(list(e.values)) for e in response.embeddings]


def embed_own(model: own_model.OwnModel, texts: list[str]) -> list[list[float]]:
    """One batch through the workspace's endpoint. Raises OwnModelFailed with a reason the user can act on."""
    from ai_pipeline.providers import OwnModelFailed, _post

    body: dict = {"model": model.embed_model, "input": texts}
    if model.embed_dimensions:
        body["dimensions"] = DIMENSIONS
    try:
        own_model.check_endpoint(model.base_url)
        response = _post(f"{model.base_url}/embeddings", body, model.api_key)
    except own_model.OwnModelError as exc:
        raise OwnModelFailed([f"workspace: {exc}"]) from exc
    except Exception as exc:  # httpx errors: the endpoint did not answer
        raise OwnModelFailed([f"workspace: {type(exc).__name__}"]) from exc
    if response.status_code != 200:
        raise OwnModelFailed([f"workspace: embeddings HTTP {response.status_code}"])
    try:
        rows = sorted(response.json()["data"], key=lambda row: row.get("index", 0))
        vectors = [[float(x) for x in row["embedding"]] for row in rows]
    except (ValueError, KeyError, TypeError) as exc:
        raise OwnModelFailed(["workspace: the embeddings reply was not in the OpenAI format"]) from exc
    if len(vectors) != len(texts):
        raise OwnModelFailed([f"workspace: asked for {len(texts)} embeddings, got {len(vectors)}"])
    wrong = next((len(v) for v in vectors if len(v) != DIMENSIONS), None)
    if wrong is not None:
        raise OwnModelFailed([f"workspace: the embedding model returned {wrong} numbers, Synapsed needs {DIMENSIONS}"])
    return [normalize(v) for v in vectors]


def embed_texts(texts: list[str], task_type: str = "RETRIEVAL_DOCUMENT") -> list[list[float]]:
    """Embed texts in batches. Use task_type="RETRIEVAL_QUERY" for search queries."""
    own = own_model.current()
    vectors: list[list[float]] = []
    for i in range(0, len(texts), BATCH_SIZE):
        batch = texts[i : i + BATCH_SIZE]
        vectors.extend(embed_own(own, batch) if own else _embed_batch(batch, task_type))
    return vectors
