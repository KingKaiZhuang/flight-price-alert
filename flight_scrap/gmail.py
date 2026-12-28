"""使用固定的 Gmail 寄件帳號，通知已開啟 Email 的 FlightScrap 使用者。"""

import smtplib
import ssl
from contextlib import closing
from email.headerregistry import Address
from email.message import EmailMessage

from .database import open_database
from .email_template import fare_email
from .local_files import env_value
from .fare_alerts import NotificationError, send_fare_alerts


class GmailError(NotificationError):
    pass


def email_address(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        address = Address(addr_spec=value.strip())
    except ValueError:
        return None
    return address.addr_spec if address.username and address.domain else None


def smtp_settings():
    sender = email_address(env_value("GMAIL_FROM_EMAIL"))
    password = "".join(env_value("GMAIL_APP_PASSWORD").split())
    return (sender, password) if sender and len(password) == 16 and password.isascii() else None


def email_status(user_id):
    with open_database() as connection:
        row = connection.execute("""
            SELECT email, email_verified, email_alerts FROM users WHERE id = ?
        """, (user_id,)).fetchone()
    if not row:
        raise GmailError("找不到目前的 FlightScrap 帳號。")
    address, verified, enabled = row
    return {
        "address": address,
        "verified": bool(verified and email_address(address)),
        "enabled": bool(enabled),
        "configured": smtp_settings() is not None,
    }


def set_email_alerts(user_id, enabled):
    with open_database() as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        row = connection.execute("SELECT email, email_verified FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise GmailError("找不到目前的 FlightScrap 帳號。")
        if enabled and not (row[1] and email_address(row[0])):
            raise GmailError("請以已驗證信箱的 Google 帳號重新登入。")
        connection.execute("UPDATE users SET email_alerts = ? WHERE id = ?", (int(enabled), user_id))


def email_recipient(user_id):
    if user_id is None:
        return None
    with open_database() as connection:
        row = connection.execute("""
            SELECT email FROM users WHERE id = ? AND email_verified = 1 AND email_alerts = 1
        """, (user_id,)).fetchone()
    return email_address(row[0]) if row else None


def send_email(recipient, text, *, subject="FlightScrap｜票價低於預算", html=None):
    settings = smtp_settings()
    if settings is None:
        raise GmailError("尚未設定 Gmail 寄件帳號及應用程式密碼。")
    sender, password = settings
    message = EmailMessage()
    message["From"] = Address("FlightScrap", addr_spec=sender)
    message["To"] = Address(addr_spec=recipient)
    message["Subject"] = subject
    message.set_content(text)
    if html:
        # 收件軟體不顯示 HTML 時，改讀上面的純文字版。
        message.add_alternative(html, subtype="html")

    stage = "連線 Gmail SMTP"
    try:
        with closing(smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=12, context=ssl.create_default_context())) as smtp:
            stage = "驗證 Gmail 寄件帳號"
            sign_in(smtp, sender, password)
            stage = "寄送郵件"
            smtp.send_message(message, from_addr=sender, to_addrs=[recipient])
    except smtplib.SMTPAuthenticationError as error:
        raise GmailError(
            f"Gmail 拒絕寄件登入（SMTP {error.smtp_code}）。請確認應用程式密碼由寄件信箱產生。"
        ) from None
    except smtplib.SMTPRecipientsRefused:
        raise GmailError("Gmail 未接受這個收件地址。") from None
    except smtplib.SMTPResponseException as error:
        raise GmailError(f"{stage}失敗（SMTP {error.smtp_code}）。") from None
    except (smtplib.SMTPException, OSError):
        raise GmailError(f"{stage}時連線中斷或發生連線問題。") from None


def sign_in(smtp, sender, password):
    # 使用伺服器公告的 LOGIN，將帳號與應用程式密碼分別回覆給已驗證的 TLS 連線。
    smtp.ehlo_or_helo_if_needed()
    try:
        if "LOGIN" in smtp.esmtp_features.get("auth", "").upper().split():
            smtp.user, smtp.password = sender, password
            smtp.auth("LOGIN", smtp.auth_login, initial_response_ok=False)
        else:
            smtp.login(sender, password, initial_response_ok=False)
    finally:
        smtp.password = None


def notify_email_fares(itinerary, budget, alert_fares, *, user_id, recipient):
    def send(content):
        # 查價期間若關閉通知或更換信箱，略過原先等待送出的信件。
        if email_recipient(user_id) != recipient:
            raise GmailError("Email 通知設定已變更，請重新查價。")
        send_email(recipient, content.text, subject=content.subject, html=content.html)

    return send_fare_alerts(itinerary, budget, alert_fares, ["email", user_id, recipient], send, fare_email)
