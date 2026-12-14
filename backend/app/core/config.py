from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Server settings, read from the environment or backend/.env."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Database: the app role (RLS enforced) and the owner role (migrations/seed only).
    database_url: str = ""
    database_url_admin: str = ""

    # Neon Auth: base URL of the Managed Better Auth instance.
    neon_auth_base_url: str = ""

    # Neon Object Storage (S3-compatible).
    neon_storage_endpoint: str = ""
    neon_storage_region: str = ""
    neon_storage_access_key: str = ""
    neon_storage_secret_key: str = ""
    neon_storage_bucket: str = "resources"

    # AI providers.
    groq_api_key: str = ""
    groq_model_whisper: str = "whisper-large-v3-turbo"
    google_api_key: str = ""
    gemini_embed_model: str = "gemini-embedding-001"

    # Chat models. Each id is a setting because free catalogs change without notice.
    groq_model_fast: str = "openai/gpt-oss-20b"
    gemini_model: str = "gemini-3.5-flash-lite"
    sealion_api_key: str = ""
    sealion_model: str = "aisingapore/Qwen-SEA-LION-v4.5-27B-IT"
    # Provider order per language group; names are groq-fast, gemini, sealion.
    llm_chain_en: str = "groq-fast,gemini,sealion"
    llm_chain_other: str = "gemini,sealion,groq-fast"
    # Clustering: a pain point at or above the join similarity joins its nearest theme, below the new
    # similarity it starts one, in between an LLM agent decides. Gemini embeddings are compressed
    # (unrelated pain points still score 0.71-0.82), so these are higher than a naive 0.70 / 0.85.
    cluster_join_similarity: float = 0.90
    cluster_new_similarity: float = 0.81
    cluster_agent_max_steps: int = 4
    # Chat may call read-only tools over the campaign (counts, rankings, the roadmap) before it answers.
    chat_tools: bool = True
    chat_tool_max_steps: int = 5
    # Also offer the analysis tools (forecast, what-if, recent changes, matrix, health); see evals/results/RESULTS.md.
    chat_analysis_tools: bool = False

    # Per-user rate limits (see app/core/rate_limit.py). RATE_LIMITS overrides single buckets, e.g. {"chat": [30, 600]}
    # as [per minute, per day].
    rate_limit_enabled: bool = True
    rate_limits: str = ""

    # An analysis run lives inside one request (300 s on Vercel), so it takes a batch of resources.
    analyze_batch_size: int = 4  # ten sources took about 300 s in Lab 2 when grouping called the agent; four leave room
    analyze_stale_minutes: int = 6  # a run with no end event after this long is treated as dead
    llm_max_wait_seconds: float = 20.0  # longest we wait for a provider's budget before skipping it

    # Local name-detection models for non-English text (blank disables a model).
    pii_malay_model: str = "mesolitica/ner-t5-small-standard-bahasa-cased"
    pii_warmup: bool = False  # load the models at startup instead of on first use (costs CPU on every cold start)
    pii_malay_int8: bool = True  # compress the Malay model to int8: about half the CPU, same names found on tests

    # Ingestion limits and tools.
    max_upload_mb: int = 50

    # GitHub issues as a source (optional): without a token GitHub allows about 60 requests an hour per address,
    # which a hosted API shares; a token with no scopes (public data only) raises that to 5,000.
    github_token: str = ""

    # Jira (optional): each workspace connects its own Jira through one Atlassian OAuth 2.0 (3LO) app registered
    # for Synapsed. When any of these is blank the Jira card in Settings says the server is not set up.
    atlassian_client_id: str = ""
    atlassian_client_secret: str = ""
    atlassian_redirect_uri: str = ""  # https://<api>/api/v1/integrations/jira/callback
    integrations_secret_key: str = ""  # a Fernet key: encrypts stored tokens and signs the OAuth state

    # Notion (optional): the same idea with one public Notion integration (OAuth). Blank means the Notion card says the
    # server is not set up. The stored tokens use integrations_secret_key above.
    notion_client_id: str = ""
    notion_client_secret: str = ""
    notion_redirect_uri: str = ""  # https://<api>/api/v1/integrations/notion/callback

    # The weekly email. SMTP login of the sending mailbox (a Gmail app password works); blank means no email is sent.
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 465
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_sender: str = ""  # defaults to the username
    smtp_sender_name: str = "Synapsed"
    cron_secret: str = ""  # the scheduler sends it as "Authorization: Bearer <secret>"; it also signs unsubscribe links
    public_api_url: str = "https://synapsed-api.vercel.app"  # for the unsubscribe link in the email
    public_web_url: str = "https://synapsed-web.vercel.app"

    # CORS: the deployed frontend origin(s), separated by commas (the app can be opened from more than one Vercel
    # address), and the local dev server.
    frontend_origin: str = ""

    @property
    def cors_origins(self) -> list[str]:
        origins = ["http://localhost:5173"]
        for origin in self.frontend_origin.split(","):
            origin = origin.strip().rstrip("/")
            if origin and origin not in origins:
                origins.append(origin)
        return origins


@lru_cache
def get_settings() -> Settings:
    return Settings()
