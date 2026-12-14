# Evals

Scripts that measure Synapsed's search and chat against labelled questions. The findings, and what each one changed in the app, are in [results/RESULTS.md](results/RESULTS.md).

| File | What it does |
|---|---|
| `eval_retrieval.py` | Ranks the demo campaign's sources for 58 labelled questions with each search method, and reports hit@k and MRR overall and by question type |
| `retrieval_questions.json` | The labelled questions: category, language, the question, and every demo source that answers it (empty for questions with no answer) |
| `retrieval_variants.py` | The search methods compared: the app's own, the same with one list switched off, and the variations that were measured and not shipped |
| `metrics.py` | hit@k, MRR and the summary for questions with no answer |
| `build_eval_embeddings.py` | Embeds the questions once and caches them in `query_embeddings.json.gz`, so runs make no model calls |
| `eval_bigcorpus.py` | The same comparison on 361 passages from 60 package READMEs, with 120 generated questions |
| `eval_grounding.py` | Sends questions through the app's real answer code and checks answers, refusals and citations |
| `eval_injection.py` | Hides instructions in a source and checks whether the chat obeys them |
| `eval_injection_extraction.py` | The same for the extraction prompt |
| `eval_pii.py` | Compares personal-detail scrubber variants on the same files: identical findings, and CPU cost |
| `test_retrieval_eval.py` | Tests for the metrics, the question file and the search methods |

## Running

Everything runs from `backend/` with the backend's virtual environment, so the scripts import the app's own code.

```bash
cd backend

# Tests for the eval itself (the database test is skipped without DATABASE_URL)
.venv/Scripts/python -m pytest ../evals/test_retrieval_eval.py -q

# Retrieval on the demo campaign: no model calls
.venv/Scripts/python ../evals/eval_retrieval.py --json results/run.json

# Only some methods, or the first 10 questions
.venv/Scripts/python ../evals/eval_retrieval.py --variants synapsed synapsed_vector --limit 10

# Larger corpus: the first run builds big_cache.json.gz (model calls), later runs reuse it
.venv/Scripts/python ../evals/eval_bigcorpus.py --json results/big.json

# Grounding and prompt injection: real model calls, paced for free tiers
.venv/Scripts/python ../evals/eval_grounding.py --json results/grounding.json
.venv/Scripts/python ../evals/eval_injection.py --repeats 2 --json results/injection.json
```

`--json` paths are relative to `evals/`. On macOS or Linux use `.venv/bin/python`.

The database scripts need `DATABASE_URL` and `DATABASE_URL_ADMIN`. They create a throwaway workspace, load the demo campaign into it (its vectors ship with the app) and always delete it afterwards. Use a development database, not production. Scripts that call models need the same provider keys as the API.

If you add or change a question, run `build_eval_embeddings.py` to embed it; only new texts are sent.
