"""Sending the weekly digest: one plain HTML email through SMTP, and the signed link that turns it off."""

import hashlib
import hmac
import smtplib
from email.message import EmailMessage
from email.utils import formataddr
from html import escape

from app.core.config import Settings


class MailNotConfigured(Exception):
    """The server has no SMTP login, so nothing can be sent."""


def unsubscribe_token(settings: Settings, user_id) -> str:
    """Proves a link came from us. It never expires because all it can do is switch the email off."""
    return hmac.new(hashlib.sha256(b"unsubscribe:" + settings.cron_secret.encode()).digest(), str(user_id).encode(), hashlib.sha256).hexdigest()


def valid_unsubscribe(settings: Settings, user_id, token: str) -> bool:
    return bool(settings.cron_secret) and hmac.compare_digest(unsubscribe_token(settings, user_id), token)


def unsubscribe_link(settings: Settings, user_id) -> str:
    return f"{settings.public_api_url.rstrip('/')}/api/v1/email/unsubscribe?user={user_id}&token={unsubscribe_token(settings, user_id)}"


def send_mail(settings: Settings, to: str, subject: str, html: str, text: str) -> None:
    if not (settings.smtp_username and settings.smtp_password):
        raise MailNotConfigured("SMTP_USERNAME and SMTP_PASSWORD are not set")
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = formataddr((settings.smtp_sender_name, settings.smtp_sender or settings.smtp_username))
    message["To"] = to
    message.set_content(text)
    message.add_alternative(html, subtype="html")
    with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=20) as smtp:
        smtp.login(settings.smtp_username, settings.smtp_password)
        smtp.send_message(message)


ROLE_TEXT = {
    "pm": "a PM: you can change everything the team shares, and invite people",
    "researcher": "a researcher: you can add sources, run the analysis, and write personas and PRDs",
    "viewer": "a viewer: you can read everything, ask questions and export",
}


def render_invite(workspace: str, inviter: str, role: str, link: str, days: int) -> tuple[str, str]:
    """(html, text) for an invite to join a workspace. The link is the secret: it works once, for the address it was sent to."""
    what = ROLE_TEXT.get(role, role)
    lines = [f"{inviter} invited you to {workspace} on Synapsed, as {what}.", "", f"Open this link and sign in (or create an account) with this email address to join: {link}",
             "", f"The link works once and expires in {days} days. If you were not expecting it, you can ignore this email."]
    html = [f"<p><strong>{escape(inviter)}</strong> invited you to <strong>{escape(workspace)}</strong> on Synapsed, as {escape(what)}.</p>",
            f"<p><a href=\"{escape(link)}\" style=\"display:inline-block;background:#059669;color:#fff;text-decoration:none;padding:10px 20px;border-radius:999px\">Join {escape(workspace)}</a></p>",
            "<p style=\"color:#444\">Sign in, or create an account, with the email address this was sent to.</p>",
            f"<p style=\"color:#666;font-size:12px\">The link works once and expires in {days} days. If you were not expecting it, you can ignore this email.<br>If the button does not work, paste this into your browser: {escape(link)}</p>"]
    return "<div style=\"font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111\">" + "".join(html) + "</div>", "\n".join(lines)


def render_digest(name: str, campaigns: list[dict], web_url: str, unsubscribe_url: str) -> tuple[str, str]:
    """(html, text) for one person. Each campaign dict: name, new_insights, waiting, themes [{label, impact}], changes [str]."""
    hello = f"Hi {name.split()[0]}," if name.strip() else "Hi,"
    html = [f"<p>{escape(hello)}</p>", "<p>Here is what changed in your Synapsed campaigns this week.</p>"]
    text = [hello, "", "Here is what changed in your Synapsed campaigns this week.", ""]
    for c in campaigns:
        html.append(f"<h3 style=\"margin:20px 0 4px\">{escape(c['name'])}</h3>")
        text.append(c["name"])
        facts = [f"{c['new_insights']} new pain points this week"]
        if c["waiting"]:
            facts.append(f"{c['waiting']} {'source' if c['waiting'] == 1 else 'sources'} waiting for your review")
        html.append("<p style=\"margin:0 0 6px\">" + escape(" · ".join(facts)) + "</p>")
        text.append("  " + " · ".join(facts))
        if c["changes"]:
            html.append("<ul>" + "".join(f"<li>{escape(m)}</li>" for m in c["changes"]) + "</ul>")
            text += [f"  - {m}" for m in c["changes"]]
        if c["themes"]:
            html.append("<p style=\"margin:6px 0 2px\"><strong>Top themes</strong></p><ol>" + "".join(f"<li>{escape(t['label'])} ({t['impact']:g}/100)</li>" for t in c["themes"]) + "</ol>")
            text += ["  Top themes:"] + [f"  {i}. {t['label']} ({t['impact']:g}/100)" for i, t in enumerate(c["themes"], 1)]
        text.append("")
    html.append(f"<p><a href=\"{escape(web_url)}/dashboard\">Open Synapsed</a></p>")
    html.append(f"<p style=\"color:#666;font-size:12px\">You get this because you turned on the weekly email in Settings. <a href=\"{escape(unsubscribe_url)}\">Turn it off</a>.</p>")
    text += [f"Open Synapsed: {web_url}/dashboard", "", f"Turn this email off: {unsubscribe_url}"]
    return "<div style=\"font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111\">" + "".join(html) + "</div>", "\n".join(text)
