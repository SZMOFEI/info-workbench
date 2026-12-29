import { readFileSync } from 'node:fs';

const [owner, repo] = (process.env.GITHUB_REPOSITORY || 'SZMOFEI/info-workbench').split('/');
const api = process.env.GITHUB_API_URL || 'https://api.github.com';
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.error('Set GITHUB_TOKEN first');
  process.exit(1);
}

const labels = JSON.parse(readFileSync(new URL('../labels.json', import.meta.url), 'utf8'));
async function req(path, method, body) {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

const existing = new Set();
for (let page = 1; ; page++) {
  const rows = await req(`/repos/${owner}/${repo}/labels?per_page=100&page=${page}`, 'GET');
  rows.forEach((l) => existing.add(l.name));
  if (rows.length < 100) break;
}
for (const l of labels) {
  if (existing.has(l.name)) {
    await req(`/repos/${owner}/${repo}/labels/${encodeURIComponent(l.name)}`, 'PATCH', {
      color: l.color,
      description: l.description,
    });
    console.log(`updated ${l.name}`);
  } else {
    await req(`/repos/${owner}/${repo}/labels`, 'POST', l);
    console.log(`created ${l.name}`);
  }
}
