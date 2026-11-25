"""CORS preflights: answered for the app's own origin, and cacheable for a day so browsers ask less often."""

from fastapi.testclient import TestClient

from app.main import app

PREFLIGHT = {"Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization"}


def test_a_preflight_from_the_app_is_allowed_and_cached_for_a_day():
    response = TestClient(app).options("/api/v1/campaigns", headers={"Origin": "http://localhost:5173", **PREFLIGHT})
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert response.headers["access-control-max-age"] == "86400"


def test_a_preflight_from_another_site_is_refused():
    response = TestClient(app).options("/api/v1/campaigns", headers={"Origin": "https://evil.example", **PREFLIGHT})
    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers
