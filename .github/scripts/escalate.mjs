const [owner, repo] = (process.env.GITHUB_REPOSITORY || 'SZMOFEI/info-workbench').split('/');
const api = process.env.GITHUB_API_URL || 'https://api.github.com';
const token = process.env.GITHUB_TOKEN;
const event = process.env.EVENT_NAME || '';
const actor = process.env.ACTOR || '';
const feishuWebhook = process.env.FEISHU_WEBHOOK || '';
const dryRun = process.env.DRY_RUN === '1';

if (!token) {
  console.error('GITHUB_TOKEN is required');
  process.exit(1);
}
if ((event === 'issues' || event === 'issue_comment') && actor === 'github-actions[bot]') {
  console.log('Self-triggered event, skip to avoid loops');
  process.exit(0);
}

const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
const STATUSES = ['status:backlog', 'status:todo', 'status:in-progress', 'status:review', 'status:done'];
const DUE_RE = /(?:Due:\s*|###\s*截止日期\s*\n+\s*|###\s*目标日期\s*\n+\s*|###\s*复核日期\s*\n+\s*)(\d{4}-\d{2}-\d{2})/i;
const STALE_DAYS = 14;
const DUE_SOON_DAYS = 3;
const BOT_SIGNATURE = '[auto-escalate]';

const today = new Date().toISOString().slice(0, 10);

function daysBetween(fromDate, toDate) {
  return Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400000);
}

function parseDue(body = '') {
  const m = body.match(DUE_RE);
  return m && !Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`)) ? m[1] : null;
}

async function req(path, method = 'GET', body) {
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

async function allIssues() {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const rows = await req(`/repos/${owner}/${repo}/issues?state=all&per_page=100&page=${page}`);
    out.push(...rows.filter((i) => !i.pull_request));
    if (rows.length < 100) break;
  }
  return out;
}

async function lastBotComment(number) {
  const rows = await req(`/repos/${owner}/${repo}/issues/${number}/comments?per_page=100`);
  const bot = rows.filter((c) => c.user?.type === 'Bot' || c.user?.login?.endsWith('[bot]'));
  return bot.at(-1)?.body || '';
}

async function notifyFeishu(issue, reasons, priority) {
  if (!feishuWebhook) return;
  const text = [
    `**【${priority}】条目自动升级**`,
    issue.title,
    `原因：${reasons.join('；')}`,
    `[查看并处理](${issue.html_url})`,
  ].join('\n');
  try {
    const res = await fetch(feishuWebhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msg_type: 'markdown', content: { text } }),
    });
    if (!res.ok) console.error(`Feishu notify failed: ${res.status}`);
  } catch (err) {
    console.error(`Feishu notify failed: ${err.message}`);
  }
}

const issues = await allIssues();
let synced = 0;
let escalated = 0;

for (const issue of issues) {
  const labels = issue.labels.map((l) => l.name);
  const currentLabel = labels.find((l) => PRIORITIES.includes(l)) || 'P2';
  const currentRank = PRIORITIES.indexOf(currentLabel);
  const remove = new Set();
  const add = new Set();
  const reasons = [];

  // Keep Issue open/closed state consistent with status:* labels.
  if (issue.state === 'closed') {
    if (!labels.includes('status:done')) {
      STATUSES.filter((s) => s !== 'status:done' && labels.includes(s)).forEach((s) => remove.add(s));
      add.add('status:done');
    }
  } else if (labels.includes('status:done')) {
    // Reopened issue: move back to todo. Otherwise status:done means "close this issue".
    if (issue.state_reason === 'reopened') {
      remove.add('status:done');
      add.add('status:todo');
    }
  } else if (!STATUSES.some((s) => labels.includes(s))) {
    add.add('status:todo');
  }

  let targetRank = currentRank;
  const due = parseDue(issue.body);
  const overdue = Boolean(due && daysBetween(today, due) < 0);
  const daysLeft = due ? daysBetween(today, due) : null;
  const updatedDay = issue.updated_at.slice(0, 10);
  const daysIdle = daysBetween(updatedDay, today);

  if (issue.state === 'open') {
    if (overdue) {
      targetRank = Math.min(targetRank, 0);
      add.add('overdue');
      reasons.push(`已逾期 ${-daysLeft} 天`);
    } else if (daysLeft !== null && daysLeft <= DUE_SOON_DAYS) {
      targetRank = Math.min(targetRank, 1);
      reasons.push(`距截止 ${daysLeft} 天`);
    }
    if (daysIdle >= STALE_DAYS) {
      targetRank = Math.min(targetRank, 1);
      add.add('needs-attention');
      reasons.push(`超过 ${daysIdle} 天无更新`);
    }
    if (labels.includes('blocked')) {
      targetRank = Math.min(targetRank, 1);
      reasons.push('存在阻塞依赖');
    }
    if (targetRank < currentRank) {
      remove.add(currentLabel);
      add.add(PRIORITIES[targetRank]);
      add.add('auto-escalated');
      reasons.unshift(`优先级 ${currentLabel} → ${PRIORITIES[targetRank]}`);
    }
  }

  // Clear resolved flags so labels reflect current reality.
  if (!overdue && labels.includes('overdue')) remove.add('overdue');
  if (daysIdle < STALE_DAYS && labels.includes('needs-attention')) remove.add('needs-attention');

  const finalLabels = [...new Set([...labels.filter((l) => !remove.has(l)), ...add])];
  const labelsChanged = finalLabels.length !== labels.length || finalLabels.some((l) => !labels.includes(l));
  const shouldClose = issue.state === 'open' && finalLabels.includes('status:done');

  if (!labelsChanged && !shouldClose) continue;
  synced++;

  if (!dryRun) {
    if (labelsChanged) {
      await req(`/repos/${owner}/${repo}/issues/${issue.number}/labels`, 'PUT', { labels: finalLabels });
    }
    if (shouldClose) {
      await req(`/repos/${owner}/${repo}/issues/${issue.number}`, 'PATCH', { state: 'closed' });
    }
  }

  if (targetRank < currentRank && reasons.length) {
    const signature = `${BOT_SIGNATURE} ${PRIORITIES[targetRank]} ${today}`;
    const last = await lastBotComment(issue.number);
    if (!last.includes(signature)) {
      const comment = `${signature}\n\n自动升级原因：${reasons.join('；')}。\n可修改截止日期、状态标签或补充说明后继续跟进。`;
      if (!dryRun) {
        await req(`/repos/${owner}/${repo}/issues/${issue.number}/comments`, 'POST', { body: comment });
        await notifyFeishu(issue, reasons, PRIORITIES[targetRank]);
      }
      escalated++;
    }
  }
  console.log(`${dryRun ? '[dry] ' : ''}#${issue.number} ${issue.title}: labels ${labelsChanged ? 'updated' : 'unchanged'}, ${shouldClose ? 'closed' : 'open'}`);
}

console.log(`Scanned ${issues.length} issues | synced ${synced} | escalated ${escalated}${dryRun ? ' (dry run)' : ''}`);
