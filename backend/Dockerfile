# Synapsed API for a plain Docker host (the Oracle server). Same contents as Dockerfile.vercel, listening on 8000.
# Built for arm64 (the free Oracle machines are ARM) by .github/workflows/deploy-api.yml; it also builds on x86.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/opt/huggingface

WORKDIR /app

# Dependencies first, so a code-only change does not reinstall torch.
COPY requirements.txt .
RUN pip install -r requirements.txt \
    && python -m spacy download en_core_web_sm

# Bake the Malay name model into the image so a start never downloads it.
COPY scripts/prefetch_models.py scripts/prefetch_models.py
COPY app/core/config.py app/core/config.py
COPY app/__init__.py app/__init__.py
COPY app/core/__init__.py app/core/__init__.py
RUN python scripts/prefetch_models.py

COPY . .

# Weights are in the image: never reach out to Hugging Face at runtime. Load the name models in the background at
# startup. Secrets are NOT in the image: the server passes them in as environment variables.
ENV HF_HUB_OFFLINE=1 \
    PII_WARMUP=true

RUN useradd --create-home --uid 10001 synapsed && chown -R synapsed /app
USER synapsed

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips=*"]
