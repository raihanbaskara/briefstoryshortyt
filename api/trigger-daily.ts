import { handleSchedule } from '@vercel/schedules';

export const POST = handleSchedule(async (metadata) => {
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!token) {
    throw new Error('Missing GITHUB_DISPATCH_TOKEN env var');
  }

  const url =
    'https://api.github.com/repos/raihanbaskara/briefstoryshortyt/actions/workflows/daily_report.yml/dispatches';

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      'User-Agent': 'briefstory-vercel-schedule',
    },
    body: JSON.stringify({ ref: 'main' }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub dispatch failed (${res.status}): ${body}`);
  }

  console.log(
    `DISPATCH_OK name=${metadata.name} exec=${metadata.executionId} scheduledAt=${metadata.scheduledAt.toISOString()}`
  );
});
