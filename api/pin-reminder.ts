import { handleSchedule } from '@vercel/schedules';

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

function wibHeader(d: Date): string {
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  const days = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${days[shifted.getUTCDay()]}, ${String(shifted.getUTCDate()).padStart(2, '0')} ${months[shifted.getUTCMonth()]} ${shifted.getUTCFullYear()} · ${hh}:${mm} WIB`;
}

function pickDebateComment(title: string): string {
  const t = title.toLowerCase();
  if (t.includes('peta dunia') || t.includes('mercator') || t.includes('eropa')) {
    return 'Jujur, dulu di sekolah kamu juga ngira ukuran Indonesia jauh lebih kecil dari Eropa & Greenland kan? Baru tahu hari ini atau sudah tahu dari dulu? 🌍👇';
  }
  if (t.includes('tambora') || t.includes('1816') || t.includes('musim panas')) {
    return 'Serius baru tahu kalau salju bulan Juni di Eropa & lahirnya novel Frankenstein gara-gara letusan Gunung Tambora di Indonesia? Menurutmu lebih dahsyat Tambora atau Krakatau? 🌋👇';
  }
  if (t.includes('swedia') || t.includes('tilang') || t.includes('uang tunai')) {
    return 'Kalau sistem "tilang berhadiah uang tunai" buat pengendara taat ini diterapkan di Indonesia, kira-kira jalanan bakal tertib atau malah diakalin? 😅👇';
  }
  if (t.includes('wiper') || t.includes('badai salju') || t.includes('mary')) {
    return 'Menurutmu kisah penemu wiper mobil yang nggak dapat royalti sepeser pun ini murni kalah timing atau memang sistem paten zaman dulu yang kejam? 🌧️👇';
  }
  if (t.includes('yogi') || t.includes('helmholtz') || t.includes('tasikmalaya')) {
    return '30 tahun bikin ilmuwan dunia buntu, eh malah dipecahkan orang Tasikmalaya! Jujur, baru dengar nama Prof. Yogi Erlangga hari ini atau sudah tahu dari dulu? 🇮🇩👇';
  }
  if (t.includes('sosrobahu') || t.includes('480 ton') || t.includes('bali')) {
    return 'Teknologi asli insinyur Bali ini dipakai bangun jalan tol di luar negeri, tapi jarang banget masuk buku pelajaran! Menurutmu siapa lagi penemu Indonesia yang kurang terekspos? 🇮🇩👇';
  }
  if (t.includes('nelson') || t.includes('medan') || t.includes('profesor')) {
    return 'Umur 25 tahun sudah jadi profesor termuda di Amerika Serikat, tapi jujur berapa banyak dari kita yang baru dengar nama Prof. Nelson Tansu hari ini? 👇🇮🇩';
  }
  if (t.includes('4g') || t.includes('kediri') || t.includes('petani')) {
    return 'Jujur, miris nggak sih? Patennya dipakai di standar sinyal 4G sedunia, tapi di Indonesia sendiri nama Prof. Khoirul Anwar hampir nggak pernah masuk buku pelajaran. Menurut kalian kenapa? 👇🇮🇩';
  }
  return 'Jujur, baru tahu fakta ini hari ini atau sudah tahu dari dulu? Tulis pendapatmu di komentar — siapa tahu lanjut jadi topik besok! 👇🔥';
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
  if (!r.ok) {
    throw new Error(`YouTube API ${endpoint} failed (${r.status}): ${await r.text()}`);
  }
  return r.json();
}

export const POST = handleSchedule(async (metadata) => {
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!tgToken || !tgChat) {
    throw new Error('TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID env vars missing');
  }

  const now = new Date();
  const todayKey = wibDateKey(now);
  const lines: string[] = [
    '🔔 <b>WAKTU PIN KOMENTAR! · 12:00 WIB</b>',
    `<i>${esc(wibHeader(now))}</i>`,
    '',
  ];

  let targetVid = '';
  let targetTitle = '';
  let commentText = pickDebateComment('');

  try {
    const token = await getAccessToken();
    const chData = await ytGet('channels?part=contentDetails&mine=true', token);
    const uploadsPl = chData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsPl) throw new Error('Uploads playlist not found');

    const plRes = await ytGet(`playlistItems?part=contentDetails&playlistId=${uploadsPl}&maxResults=25`, token);
    const ids: string[] = (plRes.items || []).map((it: any) => it.contentDetails.videoId);

    const vRes = ids.length
      ? await ytGet(`videos?part=snippet,status,statistics&id=${ids.join(',')}`, token)
      : { items: [] };

    const allVids: any[] = vRes.items || [];
    const pubVids = allVids
      .filter((v) => v.status?.privacyStatus === 'public')
      .sort((a, b) => String(b.snippet.publishedAt).localeCompare(String(a.snippet.publishedAt)));

    const schedToday = allVids.find(
      (v) => v.status?.publishAt && wibDateKey(new Date(v.status.publishAt)) === todayKey
    );
    const pubToday = pubVids.find(
      (v) => wibDateKey(new Date(v.snippet.publishedAt)) === todayKey
    );

    const chosen = pubToday || schedToday || pubVids[0];
    if (chosen) {
      targetVid = chosen.id;
      targetTitle = String(chosen.snippet?.title || '');
      commentText = pickDebateComment(targetTitle);

      const st = chosen.statistics || {};
      const views = Number(st.viewCount || 0);
      const likes = Number(st.likeCount || 0);
      const cmts = Number(st.commentCount || 0);
      const statusBadge = pubToday
        ? '🟢 Sudah Tayang'
        : schedToday
          ? '⏳ Sedang Proses Tayang (12:00 WIB)'
          : '📌 Video Publik Terbaru';

      lines.push(`<b>🎬 ${esc(targetTitle)}</b>`);
      lines.push(`${statusBadge} · <b>${views}</b> views · <b>${likes}</b> likes · <b>${cmts}</b> komen`);
      lines.push('');
      lines.push('<b>💬 Komentar Pin Siap Copas (tap untuk copy):</b>');
      lines.push(`<code>${esc(commentText)}</code>`);
    } else {
      lines.push('Belum ada video tayang hari ini yang terdeteksi di API.');
      lines.push('');
      lines.push(`<code>${esc(commentText)}</code>`);
    }
  } catch (err: any) {
    lines.push('⚠️ Gagal baca YouTube API (tetap kirim pengingat pin):');
    lines.push(`<code>${esc(String(err?.message || err).slice(0, 180))}</code>`);
    lines.push('');
    lines.push(`<code>${esc(commentText)}</code>`);
  }

  lines.push('');
  lines.push('<b>🔗 Buka Cepat 4 Platform:</b>');
  if (targetVid) {
    lines.push(`• <a href="https://youtube.com/shorts/${esc(targetVid)}">YouTube Shorts (video hari ini)</a>`);
  } else {
    lines.push('• <a href="https://www.youtube.com/@briefstory_id/shorts">YouTube Shorts (@briefstory_id)</a>');
  }
  lines.push('• <a href="https://www.instagram.com/briefstory_id/reels/">Instagram Reels (@briefstory_id)</a>');
  lines.push('• <a href="https://www.facebook.com/profile.php?id=61597961622623&amp;sk=reels_tab">Facebook Reels (Brief Story ID)</a>');
  lines.push('• <a href="https://www.tiktok.com/@briefstory_id">TikTok (@briefstory_id)</a>');
  lines.push('');
  lines.push('<b>Checklist 2 Menit (Kejar 50K–100K+):</b>');
  lines.push('1. Tap teks komentar di atas untuk copy &amp; <b>Pin</b> di ke-4 platform.');
  lines.push('2. Balas 3–5 komentar pertama dengan <i>pertanyaan balik</i> biar loop &amp; C/1K naik!');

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
  console.log(`VERCEL_PIN_REMINDER_OK exec=${metadata.executionId} vid=${targetVid}`);
});
