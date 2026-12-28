"""24/7 Cloud Daily Report for @briefstory_id YouTube + Shopee Affiliate Stock -> Telegram Bot.
Runs on GitHub Actions (free tier) or locally with `--dry-run`."""
from __future__ import annotations

import argparse
import html
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build

ROOT = Path(__file__).resolve().parent
STOCK_FILE = ROOT / "shopee_stock.json"
STATE_FILE = ROOT / "state" / "last_snapshot.json"
WIB = timezone(timedelta(hours=7))

SCOPES = [
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/youtube.upload",
]


def load_youtube_credentials(dry_run: bool = False) -> Credentials:
    token_raw = os.environ.get("YOUTUBE_TOKEN_JSON", "").strip()
    if not token_raw and dry_run:
        local_tok = Path(r"C:\Users\HYPE AMD\.gemini\antigravity\scratch\yt-shorts-ai\secrets\token_briefstory.json")
        if local_tok.exists():
            token_raw = local_tok.read_text(encoding="utf-8")

    if not token_raw:
        raise RuntimeError("YOUTUBE_TOKEN_JSON secret belum diisi.")

    info = json.loads(token_raw)
    # Backfill client_id / client_secret from YOUTUBE_CLIENT_SECRET if missing in token JSON
    cs_raw = os.environ.get("YOUTUBE_CLIENT_SECRET", "").strip()
    if cs_raw and ("client_id" not in info or "client_secret" not in info):
        cs = json.loads(cs_raw)
        inner = cs.get("installed") or cs.get("web") or cs
        info.setdefault("client_id", inner.get("client_id"))
        info.setdefault("client_secret", inner.get("client_secret"))
        info.setdefault("token_uri", inner.get("token_uri", "https://oauth2.googleapis.com/token"))

    creds = Credentials.from_authorized_user_info(info, SCOPES)
    if creds.expired and creds.refresh_token:
        creds.refresh(Request())
    return creds


def fetch_youtube_report(creds: Credentials, now: datetime) -> dict[str, Any]:
    yt = build("youtube", "v3", credentials=creds)
    ch = yt.channels().list(part="snippet,statistics,contentDetails", mine=True).execute()["items"][0]
    st_ch = ch["statistics"]
    subs = int(st_ch.get("subscriberCount", 0))
    total_views = int(st_ch.get("viewCount", 0))
    video_count = int(st_ch.get("videoCount", 0))

    uploads = ch["contentDetails"]["relatedPlaylists"]["uploads"]
    pl = yt.playlistItems().list(part="contentDetails", playlistId=uploads, maxResults=25).execute()
    vids = [it["contentDetails"]["videoId"] for it in pl.get("items", [])]
    resp = yt.videos().list(part="snippet,statistics,status", id=",".join(vids)).execute()

    public_videos = []
    published_dates: dict[str, tuple[str, str, str]] = {}
    scheduled_dates: dict[str, tuple[str, str, str]] = {}

    for it in resp.get("items", []):
        sn = it["snippet"]
        st = it["status"]
        sc = it.get("statistics", {})
        privacy = st.get("privacyStatus")
        pub_at = st.get("publishAt")
        views = int(sc.get("viewCount", 0))
        likes = int(sc.get("likeCount", 0))
        cmts = int(sc.get("commentCount", 0))

        if privacy == "public":
            pub_iso = sn.get("publishedAt", "")
            public_videos.append({
                "id": it["id"],
                "title": sn["title"],
                "published_at": pub_iso,
                "views": views,
                "likes": likes,
                "comments": cmts,
            })
            if pub_iso:
                dt_p = datetime.fromisoformat(pub_iso.replace("Z", "+00:00")).astimezone(WIB)
                published_dates[dt_p.strftime("%Y-%m-%d")] = (it["id"], dt_p.strftime("%H:%M WIB"), sn["title"])
        elif pub_at:
            dt_s = datetime.fromisoformat(pub_at.replace("Z", "+00:00")).astimezone(WIB)
            scheduled_dates[dt_s.strftime("%Y-%m-%d")] = (it["id"], dt_s.strftime("%H:%M WIB"), sn["title"])

    public_videos.sort(key=lambda x: x["published_at"], reverse=True)

    slots = []
    for d in range(5):
        day = now + timedelta(days=d)
        key = day.strftime("%Y-%m-%d")
        label = day.strftime("%a %d %b")
        if key in scheduled_dates:
            vid, tm, title = scheduled_dates[key]
            slots.append({"day": label, "state": "TERJADWAL", "time": tm, "id": vid, "title": title})
        elif key in published_dates:
            vid, tm, title = published_dates[key]
            slots.append({"day": label, "state": "TAYANG", "time": tm, "id": vid, "title": title})
        else:
            slots.append({"day": label, "state": "KOSONG", "time": "12:00 WIB", "id": "", "title": ""})

    return {
        "channel_title": ch["snippet"]["title"],
        "subs": subs,
        "total_views": total_views,
        "video_count": video_count,
        "public_videos": public_videos,
        "slots": slots,
    }


def load_prev_snapshot() -> dict[str, Any]:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_snapshot(data: dict[str, Any], now: datetime) -> None:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    snap = {
        "updated_at": now.isoformat(),
        "last_sent_date_wib": now.strftime("%Y-%m-%d"),
        "subs": data["subs"],
        "total_views": data["total_views"],
        "videos": {v["id"]: {"views": v["views"], "likes": v["likes"], "comments": v["comments"]} for v in data["public_videos"]},
    }
    STATE_FILE.write_text(json.dumps(snap, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def delta_str(cur: int, prev: int | None) -> str:
    if prev is None:
        return ""
    diff = cur - prev
    if diff > 0:
        return f" (<b>+{diff:,}</b>)"
    if diff < 0:
        return f" ({diff:,})"
    return " (+0)"


def build_telegram_html(yt_data: dict[str, Any] | None, yt_err: str | None, prev: dict[str, Any], now: datetime) -> str:
    esc = html.escape
    lines: list[str] = []
    lines.append(f"<b>📊 Laporan Harian Brief Story &amp; Shopee</b>")
    lines.append(f"<i>{esc(now.strftime('%A, %d %b %Y · %H:%M WIB'))}</i>")
    lines.append("")

    if yt_data:
        prev_subs = prev.get("subs")
        prev_views = prev.get("total_views")
        prev_vids = prev.get("videos", {})
        lines.append(f"<b>🎬 YouTube @briefstory_id</b>")
        lines.append(
            f"• Subs: <b>{yt_data['subs']:,}</b>{delta_str(yt_data['subs'], prev_subs)} | "
            f"Total Views: <b>{yt_data['total_views']:,}</b>{delta_str(yt_data['total_views'], prev_views)}"
        )
        lines.append("")
        lines.append("<b>🔥 5 Video Publik Terbaru:</b>")
        for v in yt_data["public_videos"][:5]:
            pv = prev_vids.get(v["id"], {}).get("views")
            lr = (v["likes"] / v["views"] * 100.0) if v["views"] else 0.0
            short_t = v["title"].replace(" #shorts", "")[:46]
            lines.append(
                f"• {esc(short_t)}\n"
                f"   👁 {v['views']:,}{delta_str(v['views'], pv)} | 👍 {v['likes']} ({lr:.1f}%) | 💬 {v['comments']}"
            )

        lines.append("")
        lines.append("<b>📅 Jadwal 5 Hari (12:00 WIB):</b>")
        empty_days = []
        for s in yt_data["slots"]:
            if s["state"] == "TERJADWAL":
                lines.append(f"• ✅ <b>{esc(s['day'])}</b> {esc(s['time'])} — {esc(s['title'][:38])}")
            elif s["state"] == "TAYANG":
                lines.append(f"• 🟢 <b>{esc(s['day'])}</b> (Sudah Tayang) — {esc(s['title'][:36])}")
            else:
                empty_days.append(s["day"])
                lines.append(f"• ⚠️ <b>{esc(s['day'])}</b> 12:00 WIB — <b>KOSONG!</b>")

        if empty_days:
            lines.append(f"\n👉 <b>Prioritas hari ini:</b> Isi slot kosong <b>{esc(empty_days[0])}</b> pakai resep <i>Upgrade v2.0</i> (Visual Hook + Seamless Loop)!")
        else:
            lines.append("\n✅ Antrean 5 hari penuh! Cek komentar & pin pertanyaan di video terbaru.")
    else:
        lines.append("<b>⚠️ YouTube API Perlu Perhatian</b>")
        lines.append(f"<code>{esc((yt_err or 'Unknown error')[:220])}</code>")
        lines.append("Refresh <code>YOUTUBE_TOKEN_JSON</code> &amp; pastikan OAuth App Google Cloud berstatus <b>Production</b>.")

    # Shopee Affiliate stock section
    if STOCK_FILE.exists():
        stock = json.loads(STOCK_FILE.read_text(encoding="utf-8"))
        items = stock.get("items", [])
        drive_url = stock.get("drive_folder_url", "")
        lines.append("")
        lines.append(f"<b>🛒 Stok Shopee Affiliate Siap Posting ({len(items)} video)</b>")
        if drive_url:
            lines.append(f"📂 <a href=\"{esc(drive_url)}\">Buka Folder Google Drive Publik</a>")
        # Rotate daily highlight so user gets fresh 2 ready-to-post picks each morning!
        if items:
            idx = now.timetuple().tm_yday % len(items)
            picks = [items[idx]]
            if len(items) > 1:
                picks.append(items[(idx + 1) % len(items)])
            for it in picks:
                lines.append(
                    f"\n• <b>{esc(it['product_name'] or it['title'])}</b>\n"
                    f"  🔗 {esc(it.get('affiliate_url') or '-')}\n"
                    f"  📝 <code>{esc(it.get('caption') or '')}</code>"
                )

    return "\n".join(lines)


def send_telegram(text_html: str) -> None:
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id:
        raise RuntimeError("TELEGRAM_BOT_TOKEN atau TELEGRAM_CHAT_ID secret belum diisi.")

    url = f"https://api.telegram.org/bot{token}/sendMessage"
    # Telegram message max length is 4096 chars
    chunk = text_html[:4000]
    r = requests.post(
        url,
        json={
            "chat_id": chat_id,
            "text": chunk,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        },
        timeout=20,
    )
    if not r.ok:
        raise RuntimeError(f"Telegram API error {r.status_code}: {r.text}")
    print("TELEGRAM_SENT_OK:", r.json().get("result", {}).get("message_id"))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="Print Telegram message locally without sending.")
    args = parser.parse_args()

    now = datetime.now(WIB)
    today_wib = now.strftime("%Y-%m-%d")
    prev = load_prev_snapshot()
    event_name = os.environ.get("GITHUB_EVENT_NAME", "").strip()
    if not args.dry_run and event_name == "schedule" and prev.get("last_sent_date_wib") == today_wib:
        print(f"SKIP_ALREADY_SENT_TODAY: {today_wib} (backup cron no-op)")
        return

    yt_data = None
    yt_err = None
    try:
        creds = load_youtube_credentials(dry_run=args.dry_run)
        yt_data = fetch_youtube_report(creds, now)
        if not args.dry_run:
            save_snapshot(yt_data, now)
    except Exception as exc:
        yt_err = str(exc)

    msg = build_telegram_html(yt_data, yt_err, prev, now)
    if args.dry_run:
        print("=== DRY-RUN TELEGRAM PREVIEW ===")
        print(msg)
        return

    send_telegram(msg)
    if yt_err:
        # Still alert user on Telegram, exit 0 so daily alert isn't noisy while keeping warning visible
        print(f"WARN_YOUTUBE: {yt_err}", file=sys.stderr)


if __name__ == "__main__":
    main()
