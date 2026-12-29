import { handleSchedule } from '@vercel/schedules';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseDur(iso: string): number {
  const m = /^PT(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '');
  return m ? Number(m[1] || 0) * 60 + Number(m[2] || 0) : 0;
}

function median(nums: number[]): number {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function wibHeader(d: Date): { header: string; dayIndex: number; todayKey: string } {
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  const header = `${days[shifted.getUTCDay()]}, ${String(shifted.getUTCDate()).padStart(2, '0')} ${months[shifted.getUTCMonth()]} ${shifted.getUTCFullYear()} · ${hh}:${mm} WIB`;
  const todayKey = shifted.toISOString().slice(0, 10);
  return { header, dayIndex: shifted.getUTCDay(), todayKey };
}

function wibDateKey(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

async function getAccessToken(): Promise<string> {
  const tokRaw = (process.env.YOUTUBE_TOKEN_JSON || '').trim();
  if (!tokRaw) throw new Error('YOUTUBE_TOKEN_JSON missing');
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

  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: info.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) throw new Error(`OAuth refresh failed (${res.status}): ${await res.text()}`);
  const j = (await res.json()) as { access_token: string };
  return j.access_token;
}

async function ytGet(endpoint: string, token: string): Promise<any> {
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${endpoint}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok) throw new Error(`YouTube API error (${r.status}): ${await r.text()}`);
  return r.json();
}

// Rotating Indonesian 50K-1M+ niche search bundles (3 queries/day = 300 units / 10,000 daily quota = 3%!)
const QUERY_BUNDLES: string[][] = [
  ['fakta unik sejarah sains indonesia #shorts', 'ternyata salah buku sekolah ilmuwan #shorts', 'penemu indonesia mendunia #shorts'],
  ['fakta gila peta indonesia geografi #shorts', 'gunung api indonesia sejarah dunia #shorts', 'kisah nyata ilmuwan diremehkan #shorts'],
  ['ternyata bukan mitos sains #shorts', 'fakta sains luar angkasa indonesia #shorts', 'eksperimen gila sejarah nyata #shorts'],
  ['ilmuwan indonesia dipakai nasa dunia #shorts', 'fakta mengejutkan laut pulau jawa #shorts', 'kesalahan sejarah dunia ternyata #shorts'],
  ['teknologi unik jepang indonesia #shorts', 'fakta biologi tubuh manusia ternyata #shorts', 'penemuan tidak sengaja mendunia #shorts'],
  ['rekor gila sejarah dunia fakta #shorts', 'kenapa kapal pesawat desain unik #shorts', 'fakta matematika rumus dunia #shorts'],
  ['fakta unik indonesia jarang diketahui #shorts', 'kisah nyata insinyur indonesia #shorts', 'misteri sains terpecahkan #shorts'],
];

export const POST = handleSchedule(async (metadata) => {
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!tgToken || !tgChat) throw new Error('Missing Telegram env vars');

  const now = new Date();
  const { header, dayIndex, todayKey } = wibHeader(now);
  const lines: string[] = [
    '<b>🔬 Riset Data 50K+ &amp; Cek 8 Jam Harian</b>',
    `<i>${esc(header)} · via Vercel 24/7</i>`,
    '',
  ];

  try {
    const token = await getAccessToken();

    // 1. Check @briefstory_id latest published videos (especially today's 12:00 WIB drop at 8-hour mark!)
    const chRes = await ytGet('channels?part=contentDetails,statistics&mine=true', token);
    const ch = chRes.items[0];
    const uploads = ch.contentDetails.relatedPlaylists.uploads;
    const plRes = await ytGet(`playlistItems?part=contentDetails&playlistId=${encodeURIComponent(uploads)}&maxResults=15`, token);
    const ownIds: string[] = (plRes.items || []).map((x: any) => x.contentDetails.videoId);
    const ownSet = new Set(ownIds);

    const ownRes = await ytGet(`videos?part=snippet,statistics,status,contentDetails&id=${encodeURIComponent(ownIds.join(','))}`, token);
    const ownPub = (ownRes.items || [])
      .filter((it: any) => it.status?.privacyStatus === 'public')
      .map((it: any) => {
        const v = Number(it.statistics?.viewCount || 0);
        const l = Number(it.statistics?.likeCount || 0);
        const c = Number(it.statistics?.commentCount || 0);
        return {
          id: it.id,
          title: it.snippet.title as string,
          publishedAt: it.snippet.publishedAt as string,
          durS: parseDur(it.contentDetails?.duration || ''),
          views: v,
          likes: l,
          comments: c,
          lr: v ? (l / v) * 100 : 0,
          c1k: v ? (c / v) * 1000 : 0,
        };
      })
      .sort((a: any, b: any) => b.publishedAt.localeCompare(a.publishedAt));

    const todayVid = ownPub.find((x: any) => wibDateKey(x.publishedAt) === todayKey) || ownPub[0];
    if (todayVid) {
      let verdict = '⚠️ DI BAWAH SINYAL 50K';
      const gaps: string[] = [];
      if (todayVid.durS > 45) gaps.push(`durasi kepanjangan (${todayVid.durS}s > target 35–42s)`);
      if (todayVid.lr < 2.5) gaps.push(`like rate rendah (${todayVid.lr.toFixed(1)}% < 2.5% → hook/topik kurang nendang)`);
      if (todayVid.c1k < 0.5) gaps.push(`komentar sepi (${todayVid.c1k.toFixed(2)}/1K → perlu pancingan debat lebih tajam)`);

      let tip = gaps.length ? `Kurang di: ${gaps.join('; ')}.` : 'Cek retensi 0:03–0:10 di Studio & variasi visual 3D custom.';
      if (todayVid.views >= 50000) {
        verdict = '🏆 TEMBUS 50K+!';
        tip = 'Replikasi persis hook, topik debat, & durasi video ini!';
      } else if (todayVid.views >= 5000 || todayVid.lr >= 2.5) {
        verdict = '🚀 SINYAL VIRAL 50K+!';
        tip = todayVid.comments < 3
          ? 'SEGERA pin & balas komentar pancingan biar tembus gelombang 50K–100K!'
          : 'Momentum bagus — terus balas komentar baru & siapkan sekuel setipe!';
      }
      lines.push('<b>⏱ Evaluasi Video Terbaru (Cek 8 Jam):</b>');
      lines.push(`• <b>${verdict}</b>`);
      lines.push(`• ${esc(todayVid.title.replace(' #shorts', '').slice(0, 52))}`);
      lines.push(
        `• 👁 <b>${todayVid.views.toLocaleString('en-US')}</b> | 👍 ${todayVid.likes} (<b>${todayVid.lr.toFixed(1)}%</b>) | 💬 ${todayVid.comments} (${todayVid.c1k.toFixed(2)}/1K) | ⏱ ${todayVid.durS}s`
      );
      lines.push(`• 🔍 <i>${esc(tip)}</i>`);
      lines.push('');
    }

    // 2. Live Indonesian 50K-1M+ Competitor Benchmark (3 rotating queries)
    const queries = QUERY_BUNDLES[dayIndex % QUERY_BUNDLES.length];
    const compIds: string[] = [];
    const seen = new Set(ownSet);
    const publishedAfter = new Date(now.getTime() - 180 * 86400000).toISOString();

    for (const q of queries) {
      const sRes = await ytGet(
        `search?part=id&type=video&videoDuration=short&order=viewCount&regionCode=ID&relevanceLanguage=id&maxResults=12&publishedAfter=${encodeURIComponent(publishedAfter)}&q=${encodeURIComponent(q)}`,
        token
      );
      for (const it of sRes.items || []) {
        const vid = it.id?.videoId;
        if (vid && !seen.has(vid)) {
          seen.add(vid);
          compIds.push(vid);
        }
      }
    }

    const comps: Array<{ id: string; channel: string; title: string; durS: number; views: number; lr: number; c1k: number }> = [];
    if (compIds.length) {
      const cRes = await ytGet(`videos?part=snippet,statistics,contentDetails&id=${encodeURIComponent(compIds.slice(0, 50).join(','))}`, token);
      for (const it of cRes.items || []) {
        const v = Number(it.statistics?.viewCount || 0);
        const l = Number(it.statistics?.likeCount || 0);
        const c = Number(it.statistics?.commentCount || 0);
        const durS = parseDur(it.contentDetails?.duration || '');
        if (v >= 50000 && durS >= 15 && durS <= 70) {
          comps.push({
            id: it.id,
            channel: it.snippet.channelTitle || '',
            title: it.snippet.title || '',
            durS,
            views: v,
            lr: v ? (l / v) * 100 : 0,
            c1k: v ? (c / v) * 1000 : 0,
          });
        }
      }
    }
    comps.sort((a, b) => b.views - a.views);

    lines.push(`<b>📈 Benchmark Shorts Indonesia ≥50K (${comps.length} video segar 6 bln):</b>`);
    if (comps.length) {
      const medDur = median(comps.map((x) => x.durS));
      const medLr = median(comps.map((x) => x.lr));
      const medC1k = median(comps.map((x) => x.c1k));
      lines.push(`• Median: ⏱ <b>${medDur.toFixed(0)}s</b> | 👍 <b>${medLr.toFixed(1)}%</b> | 💬 <b>${medC1k.toFixed(2)}/1K</b>`);
      lines.push('');
      lines.push('<b>🔥 Top 5 Ide/Pola Judul Viral Indonesia Hari Ini:</b>');
      for (const x of comps.slice(0, 5)) {
        const vLabel = x.views >= 1_000_000 ? `${(x.views / 1_000_000).toFixed(1)}M` : `${Math.round(x.views / 1000)}K`;
        lines.push(
          `• <b>${vLabel}</b> (${x.durS}s · LR ${x.lr.toFixed(1)}% · C ${x.c1k.toFixed(1)}/1K)\n` +
          `   <i>${esc(x.title.slice(0, 62))}</i>`
        );
      }
    } else {
      lines.push('• Belum ada video ≥50K pada klaster kata kunci hari ini (otomatis rotasi klaster besok).');
    }

    lines.push('\n🎯 <b>Target 50K–100K+ (Monetisasi 1K Subs / 10M Views):</b> C++ Ricks Clips 35–42s · Set 3D Custom · Zoom-In/Out · Anti-Spoiler 0–13s · Pin komentar jam 12:00!');
  } catch (err: any) {
    lines.push('<b>⚠️ Error Riset 50K</b>');
    lines.push(`<code>${esc(String(err?.message || err).slice(0, 240))}</code>`);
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
  if (!tgRes.ok) throw new Error(`Telegram error (${tgRes.status}): ${await tgRes.text()}`);
  console.log(`VERCEL_50K_BENCHMARK_OK exec=${metadata.executionId}`);
});
