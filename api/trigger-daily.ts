import { handleSchedule } from '@vercel/schedules';
import fs from 'node:fs';
import path from 'node:path';

interface StockItem {
  product_name?: string;
  title?: string;
  affiliate_url?: string;
  caption?: string;
}

function progressBar(cur: number, target: number, width = 10): string {
  const pct = Math.max(0, Math.min(1, target > 0 ? cur / target : 0));
  const filled = Math.round(pct * width);
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)} ${(pct * 100).toFixed(1)}%`;
}

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wibDateKey(d: Date): string {
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function wibFmt(d: Date): { header: string; dayOfYear: number } {
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  const header = `${days[shifted.getUTCDay()]}, ${String(shifted.getUTCDate()).padStart(2, '0')} ${months[shifted.getUTCMonth()]} ${shifted.getUTCFullYear()} · ${hh}:${mm} WIB`;
  const startOfYear = Date.UTC(shifted.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((shifted.getTime() - startOfYear) / 86400000);
  return { header, dayOfYear };
}

function wibDayLabel(d: Date): string {
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${days[shifted.getUTCDay()]} ${String(shifted.getUTCDate()).padStart(2, '0')} ${months[shifted.getUTCMonth()]}`;
}

function wibTimeLabel(iso: string): string {
  const d = new Date(iso);
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  return `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')} WIB`;
}

async function getAccessToken(): Promise<string> {
  const tokRaw = (process.env.YOUTUBE_TOKEN_JSON || '').trim();
  if (!tokRaw) throw new Error('YOUTUBE_TOKEN_JSON env var missing');
  const info = JSON.parse(tokRaw);

  let clientId = info.client_id;
  let clientSecret = info.client_secret;
  let tokenUri = info.token_uri || 'https://oauth2.googleapis.com/token';

  const csRaw = (process.env.YOUTUBE_CLIENT_SECRET || '').trim();
  if (csRaw && (!clientId || !clientSecret)) {
    const cs = JSON.parse(csRaw);
    const inner = cs.installed || cs.web || cs;
    clientId = clientId || inner.client_id;
    clientSecret = clientSecret || inner.client_secret;
    tokenUri = inner.token_uri || tokenUri;
  }

  const refreshRes = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: info.refresh_token,
      grant_type: 'refresh_token',
    }),
  });

  if (!refreshRes.ok) {
    throw new Error(`OAuth refresh failed (${refreshRes.status}): ${await refreshRes.text()}`);
  }
  const j = (await refreshRes.json()) as { access_token: string };
  return j.access_token;
}

async function ytGet(endpoint: string, token: string): Promise<any> {
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${endpoint}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok) throw new Error(`YouTube API ${endpoint} failed (${r.status}): ${await r.text()}`);
  return r.json();
}

export const POST = handleSchedule(async (metadata) => {
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!tgToken || !tgChat) throw new Error('Missing Telegram env vars');

  const now = new Date();
  const { header, dayOfYear } = wibFmt(now);
  const lines: string[] = [
    '<b>📊 Laporan Harian Brief Story &amp; Shopee</b>',
    `<i>${esc(header)} · via Vercel 24/7</i>`,
    '',
  ];

  try {
    const accessToken = await getAccessToken();
    const chRes = await ytGet('channels?part=snippet,statistics,contentDetails&mine=true', accessToken);
    const ch = chRes.items[0];
    const subs = Number(ch.statistics.subscriberCount || 0);
    const totalViews = Number(ch.statistics.viewCount || 0);
    const uploadsId = ch.contentDetails.relatedPlaylists.uploads;

    const plRes = await ytGet(
      `playlistItems?part=contentDetails&playlistId=${encodeURIComponent(uploadsId)}&maxResults=50`,
      accessToken
    );
    const vids = (plRes.items || []).map((x: any) => x.contentDetails.videoId).join(',');
    const vRes = await ytGet(`videos?part=snippet,statistics,status,contentDetails&id=${encodeURIComponent(vids)}`, accessToken);

    const parseDur = (iso: string): number => {
      const m = /^PT(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '');
      return m ? Number(m[1] || 0) * 60 + Number(m[2] || 0) : 0;
    };

    const cutoff90d = now.getTime() - 90 * 86400000;
    let views90d = 0;
    const publicVids: Array<{ id: string; title: string; publishedAt: string; durS: number; views: number; likes: number; comments: number }> = [];
    const pubDates = new Map<string, { time: string; title: string }>();
    const schedDates = new Map<string, { time: string; title: string }>();

    for (const it of vRes.items || []) {
      const sn = it.snippet;
      const st = it.status;
      const sc = it.statistics || {};
      const cd = it.contentDetails || {};
      if (st.privacyStatus === 'public') {
        const vw = Number(sc.viewCount || 0);
        if (sn.publishedAt && new Date(sn.publishedAt).getTime() >= cutoff90d) {
          views90d += vw;
        }
        publicVids.push({
          id: it.id,
          title: sn.title,
          publishedAt: sn.publishedAt || '',
          durS: parseDur(cd.duration || ''),
          views: vw,
          likes: Number(sc.likeCount || 0),
          comments: Number(sc.commentCount || 0),
        });
        if (sn.publishedAt) {
          pubDates.set(wibDateKey(new Date(sn.publishedAt)), { time: wibTimeLabel(sn.publishedAt), title: sn.title });
        }
      } else if (st.publishAt) {
        schedDates.set(wibDateKey(new Date(st.publishAt)), { time: wibTimeLabel(st.publishAt), title: sn.title });
      }
    }

    publicVids.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

    const remSub1 = Math.max(0, 500 - subs);
    const remVw1 = Math.max(0, 3_000_000 - views90d);
    const remSub2 = Math.max(0, 1000 - subs);
    const remVw2 = Math.max(0, 10_000_000 - views90d);
    const dailyNeeded = Math.ceil(remVw2 / 90);

    lines.push('<b>🎬 YouTube @briefstory_id</b>');
    lines.push(`• Subs: <b>${subs.toLocaleString('en-US')}</b> | Views 90 Hari: <b>${views90d.toLocaleString('en-US')}</b>`);
    lines.push('');
    lines.push('<b>💰 Progress Monetisasi Shorts (YPP 90 Hari):</b>');
    lines.push(`• <b>Tier 1</b> (500 subs · 3M): <code>${progressBar(views90d, 3_000_000)}</code>\n   Kurang <b>${remSub1} subs</b> &amp; <b>${fmtCompact(remVw1)} views</b>`);
    lines.push(`• <b>Tier 2 AdSense</b> (1K · 10M): <code>${progressBar(views90d, 10_000_000)}</code>\n   Kurang <b>${remSub2} subs</b> &amp; <b>${fmtCompact(remVw2)} views</b> (~${fmtCompact(dailyNeeded)}/hari)`);
    lines.push('');
    lines.push('<b>🎯 50K+ Scorecard (5 Video Terbaru):</b>');
    for (const v of publicVids.slice(0, 5)) {
      const lrNum = v.views ? (v.likes / v.views) * 100 : 0;
      const c1k = v.views ? (v.comments / v.views) * 1000 : 0;
      const shortT = v.title.replace(' #shorts', '').slice(0, 44);
      let badge = '⚠️ STUCK';
      let diag = '';
      if (v.views >= 50000) {
        badge = '🏆 TEMBUS 50K+';
      } else if (v.views >= 5000 || lrNum >= 2.5) {
        badge = '🚀 SINYAL 50K';
        if (v.comments === 0) diag = ' · Pin komentar sekarang!';
      } else {
        const flags: string[] = [];
        if (v.durS > 50) flags.push(`dur ${v.durS}s>50s`);
        if (lrNum < 2.2) flags.push('hook kurang misteri');
        if (v.comments === 0) flags.push('0 cmt');
        diag = flags.length ? ` · Fix: ${flags.join(', ')}` : '';
      }
      lines.push(
        `• <b>${badge}</b> — ${esc(shortT)}\n` +
        `   👁 ${v.views.toLocaleString('en-US')} | 👍 ${v.likes} (${lrNum.toFixed(1)}%) | 💬 ${v.comments} (${c1k.toFixed(2)}/1K) | ⏱ ${v.durS}s${esc(diag)}`
      );
    }

    lines.push('');
    lines.push('<b>📅 Jadwal 5 Hari (12:00 WIB):</b>');
    const emptyDays: string[] = [];
    for (let d = 0; d < 5; d++) {
      const dt = new Date(now.getTime() + d * 86400000);
      const key = wibDateKey(dt);
      const label = wibDayLabel(dt);
      if (schedDates.has(key)) {
        const s = schedDates.get(key)!;
        lines.push(`• ✅ <b>${esc(label)}</b> ${esc(s.time)} — ${esc(s.title.slice(0, 38))}`);
      } else if (pubDates.has(key)) {
        const p = pubDates.get(key)!;
        lines.push(`• 🟢 <b>${esc(label)}</b> (Sudah Tayang) — ${esc(p.title.slice(0, 36))}`);
      } else {
        emptyDays.push(label);
        lines.push(`• ⚠️ <b>${esc(label)}</b> 12:00 WIB — <b>KOSONG!</b>`);
      }
    }

    if (emptyDays.length > 0) {
      lines.push(`\n👉 <b>Prioritas hari ini:</b> Isi slot kosong <b>${esc(emptyDays[0])}</b> pakai <i>C++ Ricks Clips (35–42s, set 3D custom + zoom)</i>!`);
    } else {
      lines.push('\n✅ Antrean 5 hari penuh! Cek komentar & pin pertanyaan pancingan di video terbaru.');
    }
  } catch (err: any) {
    lines.push('<b>⚠️ YouTube API Perlu Perhatian</b>');
    lines.push(`<code>${esc(String(err?.message || err).slice(0, 240))}</code>`);
  }

  // Shopee Affiliate stock rotation
  try {
    const stockPath = path.join(process.cwd(), 'shopee_stock.json');
    if (fs.existsSync(stockPath)) {
      const stock = JSON.parse(fs.readFileSync(stockPath, 'utf-8')) as { drive_folder_url?: string; items?: StockItem[] };
      const items = stock.items || [];
      lines.push('');
      lines.push(`<b>🛒 Stok Shopee Affiliate Siap Posting (${items.length} video)</b>`);
      if (stock.drive_folder_url) {
        lines.push(`📂 <a href="${esc(stock.drive_folder_url)}">Buka Folder Google Drive Publik</a>`);
      }
      if (items.length > 0) {
        const idx = dayOfYear % items.length;
        const picks = items.length > 1 ? [items[idx], items[(idx + 1) % items.length]] : [items[idx]];
        for (const it of picks) {
          lines.push(
            `\n• <b>${esc(it.product_name || it.title || '')}</b>\n  🔗 ${esc(it.affiliate_url || '-')}\n  📝 <code>${esc(it.caption || '')}</code>`
          );
        }
      }
    }
  } catch {
    // Non-fatal
  }

  const tgRes = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: tgChat,
      text: lines.join('\n').slice(0, 4000),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });
  if (!tgRes.ok) {
    throw new Error(`Telegram sendMessage failed (${tgRes.status}): ${await tgRes.text()}`);
  }
  console.log(`VERCEL_DAILY_REPORT_OK exec=${metadata.executionId}`);
});
