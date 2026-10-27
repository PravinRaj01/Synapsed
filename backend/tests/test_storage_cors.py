import pytest

from app.core.storage import cors_rules


def test_only_our_site_may_put_an_upload():
    (rule,) = cors_rules(["https://synapsed-web.vercel.app/", " https://synapsed-web.vercel.app "])
    assert rule["AllowedOrigins"] == ["https://synapsed-web.vercel.app"]
    assert rule["AllowedMethods"] == ["PUT"]
    assert rule["AllowedHeaders"] == ["Content-Type"]


def test_the_dev_server_can_be_added():
    (rule,) = cors_rules(["https://synapsed-web.vercel.app", "http://localhost:5173"])
    assert rule["AllowedOrigins"] == ["http://localhost:5173", "https://synapsed-web.vercel.app"]


@pytest.mark.parametrize("origins", [[], [""], ["*"], ["https://ok.example", "*"], ["http://evil.example"]])
def test_open_or_insecure_origins_are_refused(origins):
    with pytest.raises(ValueError):
        cors_rules(origins)
