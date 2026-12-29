import { mkdirSync, writeFileSync } from 'node:fs';

const [owner, repo] = (process.env.GITHUB_REPOSITORY || 'SZMOFEI/info-workbench').split('/');
const api = process.env.GITHUB_API_URL || 'https://api.github.com';
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.error('GITHUB_TOKEN is required');
  process.exit(1);
}

const TYPE = { 'type:work': '作品', 'type:task': '任务', 'type:info': '信息' };
const STATUS = {
  'status:backlog': '待整理',
  'status:todo': '待办',
  'status:in-progress': '进行中',
  'status:review': '待验收',
  'status:done': '已完成',
};
const DUE_RE = /(?:Due:\s*|###\s*截止日期\s*\n+\s*|###\s*目标日期\s*\n+\s*|###\s*复核日期\s*\n+\s*)(\d{4}-\d{2}-\d{2})/i;

const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function cleanBody(body = '') {
  return body
    .replace(/^###\s*(截止日期|目标日期|复核日期|说明|简介|说明 \/ 验收标准|内容 \/ 来源链接|作品链接)\s*$/gm, '')
    .replace(/^\s*\d{4}-\d{2}-\d{2}\s*$/gm, '')
    .replace(/^\s*https?:\/\/\S+\s*$/gm, '')
    .replace(/\[auto-escalate\][\s\S]*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 420);
}

async function req(path) {
  const res = await fetch(`${api}${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

const raw = [];
for (let page = 1; page <= 10; page++) {
  const rows = await req(`/repos/${owner}/${repo}/issues?state=all&per_page=100&page=${page}`);
  raw.push(...rows.filter((i) => !i.pull_request));
  if (rows.length < 100) break;
}

const items = raw
  .filter((i) => !i.labels.some((l) => l.name === 'hide-from-portfolio'))
  .map((i) => {
    const names = i.labels.map((l) => l.name);
    const due = (i.body || '').match(DUE_RE)?.[1] || null;
    const priority = names.find((l) => /^P[0-3]$/.test(l)) || 'P2';
    const status = names.find((l) => l.startsWith('status:')) || (i.state === 'closed' ? 'status:done' : 'status:todo');
    return {
      number: i.number,
      title: i.title,
      url: i.html_url,
      type: names.find((l) => l in TYPE) || 'type:task',
      status,
      priority,
      due,
      updated: i.updated_at.slice(0, 10),
      overdue: i.state === 'open' && Boolean(due && due < new Date().toISOString().slice(0, 10)),
      desc: cleanBody(i.body),
      flags: names.filter((l) => l === 'overdue' || l === 'needs-attention' || l === 'blocked' || l === 'auto-escalated'),
    };
  })
  .sort((a, b) => a.priority.localeCompare(b.priority) || b.updated.localeCompare(a.updated));

const works = items.filter((i) => i.type === 'type:work');
const urgent = items.filter((i) => i.overdue || i.priority === 'P0' || i.priority === 'P1');
const stats = {
  total: items.length,
  works: works.length,
  active: items.filter((i) => i.status === 'status:in-progress').length,
  done: items.filter((i) => i.status === 'status:done').length,
  urgent: urgent.length,
};
const generatedAt = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

const workCards = works.length
  ? works.map((i) => `
      <article class="card">
        <div class="card-top"><span class="badge p">${esc(STATUS[i.status] || i.status)}</span><span class="badge ${esc(i.priority.toLowerCase())}">${esc(i.priority)}</span></div>
        <h3><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a></h3>
        <p>${esc(i.desc || '暂无简介')}</p>
        <div class="meta">${i.due ? `目标 ${esc(i.due)} · ` : ''}更新于 ${esc(i.updated)} · #${i.number}</div>
      </article>`).join('')
  : '<p class="empty">还没有作品条目。在仓库里新建「作品 / 项目」Issue，页面会自动更新。</p>';

const rowHtml = (i) => `
  <tr data-type="${esc(i.type)}" data-status="${esc(i.status)}" data-search="${esc((i.title + ' ' + i.desc).toLowerCase())}">
    <td><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a>${i.flags.length ? `<div class="flags">${i.flags.map((f) => `<span>${esc(f)}</span>`).join('')}</div>` : ''}</td>
    <td>${esc(TYPE[i.type] || i.type)}</td>
    <td><span class="badge p">${esc(STATUS[i.status] || i.status)}</span></td>
    <td><span class="badge ${esc(i.priority.toLowerCase())}">${esc(i.priority)}</span></td>
    <td>${i.due ? esc(i.due) : '—'}</td>
    <td>${esc(i.updated)}</td>
  </tr>`;

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>信息工作台 · 作品集合</title>
<style>
:root{--bg:#fafafa;--fg:#1f2328;--muted:#656d76;--line:#d8dee4;--card:#fff;--accent:#0969da;--p0:#b60205;--p1:#d93f0b;--p2:#9a6700;--p3:#57606a}
@media(prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--muted:#8b949e;--line:#30363d;--card:#161b22;--accent:#58a6ff;--p0:#f85149;--p1:#ff7b72;--p2:#d29922;--p3:#8b949e}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:1040px;margin:0 auto;padding:36px 20px 60px}
header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px;border-bottom:1px solid var(--line);padding-bottom:18px}
h1{margin:0;font-size:24px;font-weight:600}h2{margin:34px 0 14px;font-size:16px;font-weight:600}
.sub{color:var(--muted);font-size:12px}a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:20px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.stat b{display:block;font-size:26px;line-height:1.2}.stat span{color:var(--muted);font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px}
.card-top{display:flex;justify-content:space-between;gap:8px}.card h3{margin:10px 0 6px;font-size:15px;font-weight:600}
.card p{color:var(--muted);margin:0 0 12px;white-space:pre-line;font-size:13px}.meta{color:var(--muted);font-size:11px}
.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;border:1px solid var(--line);color:var(--muted)}
.badge.p0{color:var(--p0);border-color:var(--p0)}.badge.p1{color:var(--p1);border-color:var(--p1)}
.badge.p2{color:var(--p2);border-color:var(--p2)}.badge.p3{color:var(--p3);border-color:var(--p3)}
.badge.p{color:var(--fg)}
.urgent{background:var(--card);border:1px solid var(--line);border-left:3px solid var(--p1);border-radius:8px;padding:12px 16px;margin-top:18px}
.urgent ul{margin:6px 0 0;padding-left:18px}.empty{color:var(--muted)}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}
button,input{background:var(--card);color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:6px 12px;font:inherit;font-size:13px}
button.active{border-color:var(--accent);color:var(--accent)}input{min-width:200px;flex:1}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden;font-size:13px}
th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:500;font-size:12px}
tr:last-child td{border-bottom:none}.flags{display:flex;gap:4px;flex-wrap:wrap;margin-top:4px}
.flags span{font-size:10px;color:var(--p1);border:1px solid var(--p1);border-radius:4px;padding:0 5px}
footer{margin-top:36px;color:var(--muted);font-size:12px;border-top:1px solid var(--line);padding-top:14px}
@media(max-width:700px){td:nth-child(2),td:nth-child(6){display:none}}
</style>
</head>
<body><div class="wrap">
<header>
  <div><h1>信息工作台 · 作品集合</h1><div class="sub">数据来自 GitHub Issues，自动同步与升级 · ${esc(generatedAt)}</div></div>
  <a href="https://github.com/${esc(owner)}/${esc(repo)}" target="_blank" rel="noopener">打开仓库 / 新增条目 →</a>
</header>
<div class="stats">
  <div class="stat"><b>${stats.total}</b><span>条目总数</span></div>
  <div class="stat"><b>${stats.works}</b><span>作品</span></div>
  <div class="stat"><b>${stats.active}</b><span>进行中</span></div>
  <div class="stat"><b>${stats.done}</b><span>已完成</span></div>
  <div class="stat"><b>${stats.urgent}</b><span>需优先处理</span></div>
</div>
${urgent.length ? `<div class="urgent"><strong>需要优先处理（${urgent.length}）</strong><ul>${urgent.slice(0, 8).map((i) => `<li><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a> · ${esc(i.priority)}${i.overdue ? ' · 已逾期' : ''}</li>`).join('')}</ul></div>` : ''}
<h2>作品集合</h2>
<div class="grid">${workCards}</div>
<h2>全部条目</h2>
<div class="bar">
  <button class="active" data-filter="all">全部</button>
  <button data-filter="type:work">作品</button>
  <button data-filter="type:task">任务</button>
  <button data-filter="type:info">信息</button>
  <input id="q" placeholder="搜索标题或说明...">
</div>
<table><thead><tr><th>条目</th><th>类型</th><th>状态</th><th>优先级</th><th>截止</th><th>更新</th></tr></thead>
<tbody id="rows">${items.map(rowHtml).join('') || '<tr><td colspan="6" class="empty">暂无条目</td></tr>'}</tbody></table>
<footer>本页由 <code>.github/workflows/pages.yml</code> 从 Issues 自动生成，无需手动维护 · <a href="https://github.com/${esc(owner)}/${esc(repo)}/issues/new/choose" target="_blank" rel="noopener">新建条目</a></footer>
</div>
<script>
let filter='all';
const q=document.getElementById('q');
function apply(){const s=q.value.trim().toLowerCase();document.querySelectorAll('#rows tr').forEach(tr=>{const ok=(filter==='all'||tr.dataset.type===filter)&&(!s||tr.dataset.search.includes(s));tr.style.display=ok?'':'none';});}
document.querySelectorAll('button[data-filter]').forEach(b=>b.addEventListener('click',()=>{filter=b.dataset.filter;document.querySelectorAll('button[data-filter]').forEach(x=>x.classList.remove('active'));b.classList.add('active');apply();}));
q.addEventListener('input',apply);
</script>
</body></html>`;

mkdirSync('site', { recursive: true });
writeFileSync('site/index.html', html);
console.log(`Generated site/index.html from ${items.length} issues (${works.length} works, ${urgent.length} urgent)`);
