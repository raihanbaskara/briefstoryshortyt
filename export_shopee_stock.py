"""Export active Shopee Affiliate stock from local Brief Ops Hub (hub.db) into shopee_stock.json."""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

HUB_DB = Path(r"C:\Users\HYPE AMD\.gemini\antigravity\scratch\creator-ops-hub\data\hub.db")
OUT_JSON = Path(__file__).resolve().parent / "shopee_stock.json"
DRIVE_FOLDER_URL = "https://drive.google.com/drive/folders/1F8UUUWEO4zscZryfOBeBmsySkBep2gpe"
WIB = timezone(timedelta(hours=7))


def main() -> None:
    if not HUB_DB.exists():
        raise SystemExit(f"hub.db tidak ditemukan: {HUB_DB}")

    db = sqlite3.connect(str(HUB_DB))
    rows = db.execute(
        """
        SELECT c.id, c.status, c.scheduled_at, c.title, c.caption, p.name, p.affiliate_url, p.est_commission_idr
        FROM content_items c
        LEFT JOIN affiliate_products p ON p.id = c.affiliate_product_id
        WHERE c.affiliate_product_id IS NOT NULL AND lower(c.platform) = 'shopee'
        ORDER BY c.id DESC
        """
    ).fetchall()
    db.close()

    items = []
    for r in rows:
        items.append({
            "hub_id": r[0],
            "status": r[1],
            "scheduled_at": r[2],
            "title": r[3],
            "caption": r[4],
            "product_name": r[5],
            "affiliate_url": r[6],
            "est_commission_idr": r[7],
        })

    payload = {
        "updated_at_wib": datetime.now(WIB).strftime("%Y-%m-%d %H:%M WIB"),
        "drive_folder_url": DRIVE_FOLDER_URL,
        "items": items,
    }
    OUT_JSON.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"EXPORT_OK: {len(items)} Shopee items -> {OUT_JSON}")


if __name__ == "__main__":
    main()
