import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PORT || 4455);
const REPO = process.env.GITHUB_DATA_REPO || 'sifihub/sentinel-data';
const TOKEN = process.env.GITHUB_TOKEN || '';
const ADMIN_HTML = 'C:\\Users\\HP\\Desktop\\Sentinel-Admin\\Sentinel-Admin.html';
const BASE_DIR = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const DIST_DIR = path.resolve(BASE_DIR, '..', 'dist');
const LOCAL_DB = path.join(BASE_DIR, 'local_db.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
};

const DEFAULT_DB = {
  users: [],
  applications: [],
  communities: [],
  opportunities: [
    { id: 'OPP-01', category: 'Hackathon', title: 'Networkathon 2026 — Global Edge Sprint', dates: 'Dec 20, 2026 – Jan 20, 2027', description: 'Started by Baylight Community. +50 pts per daily support code for registered users only.', linkLabel: 'Open Public Site', linkUrl: 'https://nexusprime1112.github.io/sentinel/', status: 'LIVE' },
    { id: 'OPP-02', category: 'Social', title: 'Next Hackathon — Earn via Posts', dates: 'Announcing Jan 5, 2027', description: 'Just 100 followers needed — join now and earn; more followers = more rewards.', linkLabel: 'Join & Register', linkUrl: 'https://nexusprime1112.github.io/sentinel/', status: 'UPCOMING' },
    { id: 'OPP-03', category: 'Crypto', title: 'Crypto Build in Public Hackathon', dates: 'Launches Jan 5, 2027', description: 'Apply even with 0 funds — we provide the funds and promote your launch! You find the team.', linkLabel: 'Join & Register', linkUrl: 'https://sentiniel.online/', status: 'UPCOMING' },
  ],
  announcements: [],
  collabs: [],
};

function readLocalDb() {
  try {
    if (fs.existsSync(LOCAL_DB)) {
      return { ...DEFAULT_DB, ...JSON.parse(fs.readFileSync(LOCAL_DB, 'utf8')) };
    }
  } catch {
    // ignore
  }
  return DEFAULT_DB;
}

function writeLocalDb(db) {
  fs.writeFileSync(LOCAL_DB, JSON.stringify(db, null, 2) + '\n', 'utf8');
}

let writeQueue = Promise.resolve();
let inFlightRequests = 0;
function withWriteLock(fn) {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.catch(() => {});
  return next;
}

async function loadDbWithGitHub() {
  const db = readLocalDb();
  if (TOKEN) {
    const usersFile = await githubGetFile('data/users.json');
    const appsFile = await githubGetFile('data/applications.json');
    const annsFile = await githubGetFile('data/announcements.json');
    if (usersFile?.data?.users) db.users = usersFile.data.users;
    if (appsFile?.data?.applications) db.applications = appsFile.data.applications;
    if (annsFile?.data?.announcements) db.announcements = annsFile.data.announcements;
    writeLocalDb(db);
  }
  return db;
}

async function githubGetFile(filePath) {
  if (!TOKEN) return null;
  const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${filePath}?t=${Date.now()}`, {
    headers: { Authorization: `token ${TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'SentinelServer', 'Cache-Control': 'no-cache' },
  });
  if (!res.ok) return null;
  const data = await res.json();
  return { sha: data.sha, data: JSON.parse(Buffer.from(data.content, 'base64').toString('utf8')) };
}

async function githubPutRaw(repo, filePath, rawText, message, tok) {
  if (!tok) return { ok: false, error: 'Missing GitHub token' };
  const headers = {
    Authorization: `token ${tok}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'SentinelServer',
    'Content-Type': 'application/json',
  };
  let sha;
  try {
    const chk = await fetch(`https://api.github.com/repos/${repo}/contents/${filePath}`, { headers });
    if (chk.ok) {
      const existing = await chk.json();
      sha = existing.sha;
    }
  } catch {
    // ignore
  }
  const content = Buffer.from(rawText, 'utf8').toString('base64');
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${filePath}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ message, content, ...(sha ? { sha } : {}) }),
  });
  return { ok: res.ok, status: res.status };
}

async function githubPutFile(filePath, obj, message) {
  if (!TOKEN) return false;
  const existing = await githubGetFile(filePath);
  const content = Buffer.from(JSON.stringify(obj, null, 2) + '\n', 'utf8').toString('base64');
  const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${filePath}`, {
    method: 'PUT',
    headers: {
      Authorization: `token ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'SentinelServer',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ message, content, ...(existing?.sha ? { sha: existing.sha } : {}) }),
  });
  return res.ok;
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const server = http.createServer(async (req, res) => {
  inFlightRequests++;
  res.on('finish', () => { inFlightRequests = Math.max(0, inFlightRequests - 1); });
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  try {
    if (url.pathname === '/admin') {
      const html = fs.readFileSync(ADMIN_HTML, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    if (!url.pathname.startsWith('/api/')) {
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
      const filePath = path.join(DIST_DIR, rel);
      if (filePath.startsWith(DIST_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        return fs.createReadStream(filePath).pipe(res);
      }
      const indexHtml = path.join(DIST_DIR, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return fs.createReadStream(indexHtml).pipe(res);
      }
    }

    if (url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, repo: REPO, githubConfigured: Boolean(TOKEN), activeRequests: inFlightRequests });
    }

    if (url.pathname === '/api/db' && req.method === 'GET') {
      const db = await loadDbWithGitHub();
      return sendJson(res, 200, db);
    }

    if (url.pathname === '/api/db' && req.method === 'POST') {
      const db = await readBody(req);
      writeLocalDb(db);
      if (TOKEN) {
        await githubPutFile('data/users.json', { users: db.users || [], updatedAt: new Date().toISOString() }, 'chore(admin): push users');
        await githubPutFile('data/applications.json', { applications: db.applications || [], updatedAt: new Date().toISOString() }, 'chore(admin): push applications');
        await githubPutFile('data/announcements.json', { announcements: db.announcements || [], updatedAt: new Date().toISOString() }, 'chore(admin): push announcements');
      }
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/announcements' && req.method === 'GET') {
      const email = (url.searchParams.get('email') || '').trim().toLowerCase();
      const id = (url.searchParams.get('id') || '').trim().toLowerCase();
      const db = await loadDbWithGitHub();
      const myTracks = [];
      if (email || id) {
        for (const a of db.applications || []) {
          const aEmail = (a.applicantEmail || '').trim().toLowerCase();
          const aId = (a.applicantDid || a.id || '').trim().toLowerCase();
          if ((email && aEmail === email) || (id && aId === id)) {
            if (a.trackTitle) myTracks.push(a.trackTitle);
            if (a.trackId) myTracks.push(a.trackId);
          }
        }
      }
      return sendJson(res, 200, {
        announcements: db.announcements || [],
        myTracks: Array.from(new Set(myTracks)),
      });
    }

    if (url.pathname === '/api/login' && req.method === 'POST') {
      const { idOrEmail, password } = await readBody(req);
      const key = (idOrEmail || '').trim().toLowerCase();
      const db = await loadDbWithGitHub();
      const found = db.users.find((u) => u.email?.toLowerCase() === key || u.id?.toLowerCase() === key);
      if (!found) return sendJson(res, 404, { error: 'User not found' });
      if (found.password && found.password !== password) return sendJson(res, 401, { error: 'Incorrect password' });
      return sendJson(res, 200, { user: found });
    }

    if (url.pathname === '/api/register' && req.method === 'POST') {
      const { id, name, email, handle, password } = await readBody(req);
      if (!name || !email || !password) return sendJson(res, 400, { error: 'Name, email & password required' });
      const result = await withWriteLock(async () => {
        const db = await loadDbWithGitHub();
        if (db.users.some((u) => u.email?.toLowerCase() === email.trim().toLowerCase())) {
          return { status: 409, body: { error: 'Email already registered' } };
        }
        const finalId = id || `SNT-${Math.random().toString(16).slice(2, 6).toUpperCase()}-${Math.random().toString(16).slice(2, 6).toUpperCase()}`;
        const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '') || 'user';
        const finalHandle = handle || `@${slug}-${finalId.slice(4, 8).toLowerCase()}.snt`;
        const newUser = {
          id: finalId,
          name: name.trim(),
          email: email.trim(),
          handle: finalHandle,
          password,
          role: 'Member',
          points: 0,
          pendingReferralPoints: 0,
          phone: '',
          gradYear: '',
          location: '',
          joinedAt: new Date().toISOString().slice(0, 10),
          status: 'active',
        };
        db.users.unshift(newUser);
        writeLocalDb(db);
        if (TOKEN) await githubPutFile('data/users.json', { users: db.users, updatedAt: new Date().toISOString() }, `feat(auth): register ${newUser.email}`);
        return { status: 200, body: { user: newUser } };
      });
      return sendJson(res, result.status, result.body);
    }

    if (url.pathname === '/api/profile' && req.method === 'POST') {
      const body = await readBody(req);
      await withWriteLock(async () => {
        const db = await loadDbWithGitHub();
        const idx = db.users.findIndex((u) => u.id === body.identityKey || u.email?.toLowerCase() === body.email?.toLowerCase());
        if (idx !== -1) {
          db.users[idx] = {
            ...db.users[idx],
            name: body.displayName || db.users[idx].name,
            phone: body.phone ?? db.users[idx].phone ?? '',
            gradYear: body.graduationYear ?? db.users[idx].gradYear ?? '',
            ...(typeof body.points === 'number' ? { points: body.points } : {}),
            location: [body.city, body.state, body.country].filter(Boolean).join(', ') || db.users[idx].location || '',
          };
          writeLocalDb(db);
          if (TOKEN) await githubPutFile('data/users.json', { users: db.users, updatedAt: new Date().toISOString() }, `chore(profile): update ${db.users[idx].email}`);
        }
      });
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/referral-status' && req.method === 'GET') {
      const email = (url.searchParams.get('email') || '').toLowerCase();
      const id = (url.searchParams.get('id') || '').toLowerCase();
      const db = await loadDbWithGitHub();
      const found = db.users.find((u) => (u.email || '').toLowerCase() === email || (u.id || '').toLowerCase() === id);
      return sendJson(res, 200, {
        pendingReferralPoints: found?.pendingReferralPoints || 0,
        points: found?.points || 0,
      });
    }

    if (url.pathname === '/api/redeem' && req.method === 'POST') {
      const { targetCode, supporterEmail, supporterPoints, isRegistered } = await readBody(req);
      const code = (targetCode || '').trim().toUpperCase();
      if (!code) return sendJson(res, 400, { error: 'Missing targetCode' });
      const reward = await withWriteLock(async () => {
        const db = await loadDbWithGitHub();
        const ownerIdx = db.users.findIndex((u) => {
          const tag = (u.name || 'USER').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'USER';
          const expected = `NET-${tag}-${(u.id || '').slice(4, 8)}`;
          return expected === code || (u.shareCode || '').toUpperCase() === code;
        });
        const refReward = isRegistered ? 100 : 5;
        if (ownerIdx !== -1) {
          db.users[ownerIdx].pendingReferralPoints = (db.users[ownerIdx].pendingReferralPoints || 0) + refReward;
        }
        if (supporterEmail) {
          const supIdx = db.users.findIndex((u) => u.email?.toLowerCase() === supporterEmail.toLowerCase());
          if (supIdx !== -1 && typeof supporterPoints === 'number') {
            db.users[supIdx].points = supporterPoints;
          }
        }
        writeLocalDb(db);
        if (TOKEN) await githubPutFile('data/users.json', { users: db.users, updatedAt: new Date().toISOString() }, `feat(referral): code ${code} (+${refReward} pending)`);
        return refReward;
      });
      return sendJson(res, 200, { ok: true, reward });
    }

    if (url.pathname === '/api/claim-referral' && req.method === 'POST') {
      const { email, identityKey } = await readBody(req);
      const claimed = await withWriteLock(async () => {
        const db = await loadDbWithGitHub();
        const idx = db.users.findIndex((u) => u.id === identityKey || u.email?.toLowerCase() === (email || '').toLowerCase());
        if (idx === -1) return 0;
        const amt = db.users[idx].pendingReferralPoints || 0;
        if (amt > 0) {
          db.users[idx].points = (db.users[idx].points || 0) + amt;
          db.users[idx].pendingReferralPoints = 0;
          writeLocalDb(db);
          if (TOKEN) await githubPutFile('data/users.json', { users: db.users, updatedAt: new Date().toISOString() }, `feat(referral): claimed +${amt} for ${db.users[idx].email}`);
        }
        return amt;
      });
      return sendJson(res, 200, { claimed });
    }

    if (url.pathname === '/api/apply' && req.method === 'POST') {
      const app = await readBody(req);
      const db = await loadDbWithGitHub();
      db.applications.unshift({ ...app, status: app.status || 'PENDING_REVIEW' });
      writeLocalDb(db);
      if (TOKEN) await githubPutFile('data/applications.json', { applications: db.applications, updatedAt: new Date().toISOString() }, `feat(apply): ${app.id || 'new'}`);
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/role-apply' && req.method === 'POST') {
      const app = await readBody(req);
      const db = readLocalDb();
      if (TOKEN) {
        const rf = await githubGetFile('data/role_applications.json');
        if (rf?.data?.roleApplications) db.roleApplications = rf.data.roleApplications;
      }
      db.roleApplications = db.roleApplications || [];
      db.roleApplications.unshift({ ...app, status: app.status || 'PENDING_REVIEW' });
      writeLocalDb(db);
      if (TOKEN) await githubPutFile('data/role_applications.json', { roleApplications: db.roleApplications, updatedAt: new Date().toISOString() }, `feat(role-apply): ${app.roleTitle || 'role'}`);
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/role-applications' && req.method === 'GET') {
      const db = readLocalDb();
      if (TOKEN) {
        const rf = await githubGetFile('data/role_applications.json');
        if (rf?.data?.roleApplications) db.roleApplications = rf.data.roleApplications;
      }
      return sendJson(res, 200, { roleApplications: db.roleApplications || [] });
    }

    if (url.pathname === '/api/users/find' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      if (!q) return sendJson(res, 200, { users: [] });
      const db = await loadDbWithGitHub();
      const matches = (db.users || [])
        .filter((u) => (u.id || '').toLowerCase() === q || (u.handle || '').toLowerCase() === q || (u.id || '').toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q))
        .slice(0, 8)
        .map((u) => ({ id: u.id, name: u.name, handle: u.handle || `@${(u.name || 'user').toLowerCase().replace(/[^a-z0-9]+/g, '.')}.snt` }));
      return sendJson(res, 200, { users: matches });
    }

    if (url.pathname === '/api/chat' && req.method === 'GET') {
      const db = readLocalDb();
      if (TOKEN) {
        const cf = await githubGetFile('data/chat.json');
        if (cf?.data) {
          db.chatServers = cf.data.servers || [];
          db.chatMessages = cf.data.messages || [];
        }
      }
      const now = Date.now();
      const cutoff24h = now - 24 * 60 * 60 * 1000;
      const cutoff30d = now - 30 * 24 * 60 * 60 * 1000;
      const messages = (db.chatMessages || []).filter((m) => {
        const isCommunity = String(m.serverId || '').startsWith('comm-');
        return (m.createdAtMs || 0) >= (isCommunity ? cutoff30d : cutoff24h);
      });
      return sendJson(res, 200, { servers: db.chatServers || [], messages });
    }

    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const body = await readBody(req);
      const out = await withWriteLock(async () => {
        const db = readLocalDb();
        if (TOKEN) {
          const cf = await githubGetFile('data/chat.json');
          if (cf?.data) {
            db.chatServers = cf.data.servers || [];
            db.chatMessages = cf.data.messages || [];
          }
        }
        const now = Date.now();
        const cutoff24h = now - 24 * 60 * 60 * 1000;
        const cutoff30d = now - 30 * 24 * 60 * 60 * 1000;
        db.chatServers = db.chatServers || [];
        db.chatMessages = (db.chatMessages || []).filter((m) => {
          const isCommunity = String(m.serverId || '').startsWith('comm-');
          return (m.createdAtMs || 0) >= (isCommunity ? cutoff30d : cutoff24h);
        });
        if (body.action === 'create-server' && body.server) {
          if (!db.chatServers.some((s) => s.id === body.server.id)) {
            db.chatServers.push(body.server);
          }
        } else if (body.action === 'add-channel' && body.serverId && body.channel && body.serverId !== 'srv-sentinel') {
          db.chatServers = db.chatServers.map((s) =>
            s.id === body.serverId && !s.channels.includes(body.channel)
              ? { ...s, channels: [...s.channels, body.channel] }
              : s,
          );
        } else if (body.action === 'remove-channel' && body.serverId && body.channel && body.serverId !== 'srv-sentinel') {
          db.chatServers = db.chatServers.map((s) =>
            s.id === body.serverId
              ? { ...s, channels: s.channels.filter((c) => c !== body.channel) }
              : s,
          );
        } else if (body.action === 'mute-member' && body.serverId && body.channel && body.handle) {
          const untilMs = body.untilMs || Date.now() + 24 * 60 * 60 * 1000;
          db.chatServers = db.chatServers.map((s) => {
            if (s.id !== body.serverId) return s;
            const prevMuted = s.mutedUsers || {};
            const chMuted = prevMuted[body.channel] || {};
            return { ...s, mutedUsers: { ...prevMuted, [body.channel]: { ...chMuted, [body.handle]: untilMs } } };
          });
        } else if (body.action === 'clear-global') {
          db.chatMessages = db.chatMessages.filter((m) => m.serverId !== 'srv-sentinel');
        } else if (body.message) {
          db.chatMessages.push({ ...body.message, createdAtMs: body.message.createdAtMs || Date.now() });
        }
        writeLocalDb(db);
        if (TOKEN) {
          await githubPutFile('data/chat.json', { servers: db.chatServers, messages: db.chatMessages, updatedAt: new Date().toISOString() }, 'feat(chat): sync community (30d) & global chats');
        }
        return { servers: db.chatServers, messages: db.chatMessages };
      });
      return sendJson(res, 200, out);
    }

    if (url.pathname === '/api/collab/check-subdomain' && req.method === 'GET') {
      const sub = (url.searchParams.get('subdomain') || '').trim().toLowerCase();
      if (!sub || !/^[a-z0-9-]+$/.test(sub) || sub === 'www' || sub === '0') {
        return sendJson(res, 200, { available: false, reason: 'Invalid subdomain format' });
      }
      const db = readLocalDb();
      if (TOKEN) {
        const cf = await githubGetFile('data/collabs.json');
        if (cf?.data?.collabs) db.collabs = cf.data.collabs;
      }
      const taken = (db.collabs || []).some((c) => (c.subdomain || '').toLowerCase() === sub);
      return sendJson(res, 200, { available: !taken, subdomain: sub });
    }

    if (url.pathname === '/api/collab/account' && req.method === 'POST') {
      const body = await readBody(req);
      const mode = String(body.mode || 'login');
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const name = String(body.name || '').trim();
      if (!email || password.length < 4) {
        return sendJson(res, 400, { error: 'Valid email and password (min 4 chars) required.' });
      }
      const out = await withWriteLock(async () => {
        const db = readLocalDb();
        if (TOKEN) {
          const cf = await githubGetFile('data/collabs.json');
          if (cf?.data?.collabs) db.collabs = cf.data.collabs;
          const af = await githubGetFile('data/collab_accounts.json');
          if (af?.data?.accounts) db.collabAccounts = af.data.accounts;
        }
        db.collabAccounts = db.collabAccounts || [];
        const existing = db.collabAccounts.find((a) => a.email === email);
        if (mode === 'register') {
          if (existing) return { error: 'Account already exists. Please Log In.' };
          const acc = { email, name: name || email.split('@')[0], password, createdAt: new Date().toISOString() };
          db.collabAccounts.unshift(acc);
          writeLocalDb(db);
          if (TOKEN) await githubPutFile('data/collab_accounts.json', { accounts: db.collabAccounts, updatedAt: new Date().toISOString() }, `feat(collab-auth): register ${email}`);
          const domains = (db.collabs || []).filter((c) => (c.email || '').toLowerCase() === email || (c.ownerEmail || '').toLowerCase() === email);
          return { account: { email: acc.email, name: acc.name }, domains };
        }
        if (!existing || existing.password !== password) {
          return { error: 'Invalid email or password.' };
        }
        const domains = (db.collabs || []).filter((c) => (c.email || '').toLowerCase() === email || (c.ownerEmail || '').toLowerCase() === email);
        return { account: { email: existing.email, name: existing.name }, domains };
      });
      if (out.error) return sendJson(res, 401, { error: out.error });
      return sendJson(res, 200, { ok: true, ...out });
    }

    if (url.pathname === '/api/collab/request-presetup' && req.method === 'POST') {
      const body = await readBody(req);
      const subdomain = String(body.subdomain || '').trim().toLowerCase();
      const partnerKey = String(body.partnerKey || '').trim().toUpperCase();
      const emailChoice = String(body.emailChoice || 'new');
      const providedEmail = String(body.providedEmail || '').trim();
      const providedPassword = String(body.providedPassword || '');
      if (!subdomain || !partnerKey) return sendJson(res, 400, { error: 'Subdomain and Partner Key required.' });
      if (emailChoice === 'existing' && (!providedEmail || !providedPassword)) {
        return sendJson(res, 400, { error: 'Please enter your Email ID and Password.' });
      }
      const updated = await withWriteLock(async () => {
        const db = readLocalDb();
        if (TOKEN) {
          const cf = await githubGetFile('data/collabs.json');
          if (cf?.data?.collabs) db.collabs = cf.data.collabs;
        }
        const idx = (db.collabs || []).findIndex(
          (c) => (c.subdomain || '').toLowerCase() === subdomain && (c.partnerKey || '').toUpperCase() === partnerKey,
        );
        if (idx === -1) return null;
        db.collabs[idx].preSetupRequested = true;
        db.collabs[idx].preSetupEmailChoice = emailChoice;
        db.collabs[idx].preSetupProvidedEmail = providedEmail;
        db.collabs[idx].preSetupProvidedPassword = providedPassword;
        db.collabs[idx].preSetupStatus = db.collabs[idx].preSetupStatus === 'READY' ? 'READY' : 'PENDING_24H';
        db.collabs[idx].preSetupRequestedAt = new Date().toISOString();
        writeLocalDb(db);
        if (TOKEN) await githubPutFile('data/collabs.json', { collabs: db.collabs, updatedAt: new Date().toISOString() }, `feat(collab): pre-setup requested ${subdomain}`);
        return db.collabs[idx];
      });
      if (!updated) return sendJson(res, 403, { error: 'Invalid Subdomain or Partner Key.' });
      return sendJson(res, 200, { ok: true, collab: updated });
    }

    if (url.pathname === '/api/collab/my-domains' && req.method === 'GET') {
      const email = (url.searchParams.get('email') || '').trim().toLowerCase();
      if (!email) return sendJson(res, 400, { error: 'Email required' });
      const db = readLocalDb();
      if (TOKEN) {
        const cf = await githubGetFile('data/collabs.json');
        if (cf?.data?.collabs) db.collabs = cf.data.collabs;
      }
      const domains = (db.collabs || []).filter(
        (c) => (c.email || '').toLowerCase() === email || (c.ownerEmail || '').toLowerCase() === email,
      );
      return sendJson(res, 200, { ok: true, domains });
    }

    if (url.pathname === '/api/collab/stats' && req.method === 'GET') {
      const subdomain = (url.searchParams.get('subdomain') || '').trim().toLowerCase();
      const partnerKey = (url.searchParams.get('partnerKey') || '').trim().toUpperCase();
      if (!subdomain || !partnerKey) {
        return sendJson(res, 400, { error: 'Subdomain and Partner Key are required.' });
      }
      const db = readLocalDb();
      if (TOKEN) {
        const cf = await githubGetFile('data/collabs.json');
        if (cf?.data?.collabs) db.collabs = cf.data.collabs;
      }
      const found = (db.collabs || []).find(
        (c) => (c.subdomain || '').toLowerCase() === subdomain && (c.partnerKey || '').toUpperCase() === partnerKey,
      );
      if (!found) return sendJson(res, 403, { error: 'Invalid Subdomain or Partner Key.' });
      const referredCount = (db.collabs || []).filter(
        (c) => (c.parentSubdomain || '').toLowerCase() === subdomain,
      ).length;
      return sendJson(res, 200, {
        ok: true,
        stats: {
          subdomain: found.subdomain,
          subdomainUrl: `https://${found.subdomain}.sentiniel.online`,
          inviteUrl: `https://sentiniel.info/?ref=${found.assignedPartnerCode || `PRT-${found.subdomain.toUpperCase()}`}`,
          assignedPartnerCode: found.assignedPartnerCode || `PRT-${found.subdomain.toUpperCase()}`,
          views: found.views || 0,
          referredCount,
          status: found.status || 'PENDING_REVIEW',
          adNetwork: found.adNetwork || 'Adsterra',
          bannerAdUrl: found.bannerAdUrl || found.adScriptUrl || '',
          banner728x90: found.banner728x90 || '',
          banner468x60: found.banner468x60 || '',
          banner320x50: found.banner320x50 || '',
          banner300x250: found.banner300x250 || '',
          banner160x600: found.banner160x600 || '',
          banner160x300: found.banner160x300 || '',
          smartlinkUrl: found.smartlinkUrl || '',
          nativeAdUrl: found.nativeAdUrl || '',
          socialBarAdUrl: found.socialBarAdUrl || '',
          popunderAdUrl: found.popunderAdUrl || '',
          verificationMeta: found.verificationMeta || '',
          preSetupRequested: Boolean(found.preSetupRequested),
          preSetupStatus: found.preSetupStatus || 'NONE',
          managedEmail: found.managedEmail || found.preSetupProvidedEmail || '',
          managedEmailPass: found.managedEmailPass || found.preSetupProvidedPassword || '',
          managedAdPlatformUrl: found.managedAdPlatformUrl || '',
          managedAdPlatformId: found.managedAdPlatformId || '',
          managedAdPlatformPass: found.managedAdPlatformPass || '',
        },
      });
    }

    if (url.pathname === '/api/collab/view' && req.method === 'POST') {
      const body = await readBody(req);
      const subdomain = String(body.subdomain || '').trim().toLowerCase();
      if (!subdomain) return sendJson(res, 400, { error: 'Missing subdomain' });
      const views = await withWriteLock(async () => {
        const db = readLocalDb();
        if (TOKEN) {
          const cf = await githubGetFile('data/collabs.json');
          if (cf?.data?.collabs) db.collabs = cf.data.collabs;
        }
        const idx = (db.collabs || []).findIndex((c) => (c.subdomain || '').toLowerCase() === subdomain);
        if (idx === -1) return 0;
        db.collabs[idx].views = (db.collabs[idx].views || 0) + 1;
        writeLocalDb(db);
        if (TOKEN) await githubPutFile('data/collabs.json', { collabs: db.collabs, updatedAt: new Date().toISOString() }, `chore(collab): +1 view ${subdomain}`);
        return db.collabs[idx].views;
      });
      return sendJson(res, 200, { ok: true, views });
    }

    if (url.pathname === '/api/collab' && req.method === 'GET') {
      const db = readLocalDb();
      if (TOKEN) {
        const cf = await githubGetFile('data/collabs.json');
        if (cf?.data?.collabs) db.collabs = cf.data.collabs;
      }
      return sendJson(res, 200, { ok: true, collabs: db.collabs || [] });
    }

    if (url.pathname === '/api/collab' && req.method === 'POST') {
      const body = await readBody(req);
      const name = (body.name || '').trim();
      const email = (body.email || '').trim();
      const socialUrl = (body.socialUrl || '').trim();
      const phone = (body.phone || '').trim();
      const partnerCode = (body.partnerCode || '').trim().toUpperCase();
      const rawSub = (body.subdomain || body.name || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
      const subdomain = rawSub || `p${Math.random().toString(36).slice(2, 7)}`;
      const adNetwork = (body.adNetwork || 'Adsterra').trim();
      const adScriptUrl = (body.adScriptUrl || body.bannerAdUrl || '').trim();
      const bannerAdUrl = (body.bannerAdUrl || adScriptUrl || '').trim();
      const nativeAdUrl = (body.nativeAdUrl || '').trim();
      const socialBarAdUrl = (body.socialBarAdUrl || '').trim();
      const popunderAdUrl = (body.popunderAdUrl || '').trim();
      const verificationMeta = (body.verificationMeta || '').trim();
      if (!name || !email || !socialUrl || !phone) {
        return sendJson(res, 400, { error: 'Name, email, social media URL, and mobile number are required.' });
      }
      if (!/^[a-z0-9-]+$/.test(subdomain) || subdomain === 'www' || subdomain === '0') {
        return sendJson(res, 400, { error: 'Invalid subdomain name. Use lowercase letters, numbers, and hyphens only.' });
      }
      const result = await withWriteLock(async () => {
        const db = readLocalDb();
        if (TOKEN) {
          const cf = await githubGetFile('data/collabs.json');
          if (cf?.data?.collabs) db.collabs = cf.data.collabs;
        }
        if ((db.collabs || []).some((c) => (c.subdomain || '').toLowerCase() === subdomain)) {
          return { conflict: true };
        }
        const parentEntry = partnerCode
          ? (db.collabs || []).find((c) => (c.assignedPartnerCode || '').toUpperCase() === partnerCode)
          : null;
        const entry = {
          id: `CLB-${Math.random().toString(16).slice(2, 8).toUpperCase()}`,
          name,
          email,
          socialUrl,
          phone,
          partnerCode,
          subdomain,
          parentSubdomain: parentEntry?.subdomain || '',
          adNetwork,
          adScriptUrl,
          bannerAdUrl,
          nativeAdUrl,
          socialBarAdUrl,
          popunderAdUrl,
          verificationMeta,
          partnerKey: `PK-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
          assignedPartnerCode: `PRT-${subdomain.toUpperCase()}`,
          status: bannerAdUrl ? 'PUBLISHED' : 'PENDING_REVIEW',
          createdAt: new Date().toISOString(),
        };
        db.collabs = [entry, ...(db.collabs || [])];
        writeLocalDb(db);
        if (TOKEN) await githubPutFile('data/collabs.json', { collabs: db.collabs, updatedAt: new Date().toISOString() }, `feat(collab): ${entry.id} ${subdomain}.sentiniel.online`);
        const nexusTok = process.env.NEXUS_PAGES_TOKEN || '';
        if (nexusTok) {
          await githubPutRaw(
            'NexusPrime1112/cludlnkfrsre',
            `subdomains/${subdomain}.json`,
            JSON.stringify({ subdomain, parentSubdomain: entry.parentSubdomain, adNetwork, adScriptUrl: bannerAdUrl, bannerAdUrl, nativeAdUrl, socialBarAdUrl, popunderAdUrl, verificationMeta, assignedPartnerCode: entry.assignedPartnerCode, status: 'LIVE', updatedAt: entry.createdAt }, null, 2) + '\n',
            `feat(subdomain): register ${subdomain}.sentiniel.online`,
            nexusTok,
          );
        }
        return { entry };
      });
      if (result.conflict) {
        return sendJson(res, 409, { error: `Subdomain "${subdomain}.sentiniel.online" is already taken. Try another name.` });
      }
      return sendJson(res, 200, { ok: true, collab: result.entry, subdomainUrl: `https://${result.entry.subdomain}.sentiniel.online` });
    }

    if (url.pathname === '/api/collab/update-ads' && req.method === 'POST') {
      const body = await readBody(req);
      const subdomain = String(body.subdomain || '').trim().toLowerCase();
      const partnerKey = String(body.partnerKey || '').trim().toUpperCase();
      const adNetwork = String(body.adNetwork || 'Adsterra').trim();
      const bannerAdUrl = String(body.bannerAdUrl || body.adScriptUrl || '').trim();
      const banner728x90 = String(body.banner728x90 || '').trim();
      const banner468x60 = String(body.banner468x60 || '').trim();
      const banner320x50 = String(body.banner320x50 || '').trim();
      const banner300x250 = String(body.banner300x250 || '').trim();
      const banner160x600 = String(body.banner160x600 || '').trim();
      const banner160x300 = String(body.banner160x300 || '').trim();
      const smartlinkUrl = String(body.smartlinkUrl || '').trim();
      const nativeAdUrl = String(body.nativeAdUrl || '').trim();
      const socialBarAdUrl = String(body.socialBarAdUrl || '').trim();
      const popunderAdUrl = String(body.popunderAdUrl || '').trim();
      const verificationMeta = String(body.verificationMeta || '').trim();
      if (!subdomain || !partnerKey) {
        return sendJson(res, 400, { error: 'Subdomain and Partner Key are required.' });
      }
      const primaryBanner = bannerAdUrl || banner728x90 || banner468x60 || banner320x50 || banner300x250 || nativeAdUrl;
      const updated = await withWriteLock(async () => {
        const db = readLocalDb();
        if (TOKEN) {
          const cf = await githubGetFile('data/collabs.json');
          if (cf?.data?.collabs) db.collabs = cf.data.collabs;
        }
        const idx = (db.collabs || []).findIndex(
          (c) => (c.subdomain || '').toLowerCase() === subdomain && (c.partnerKey || '').toUpperCase() === partnerKey,
        );
        if (idx === -1) return null;
        db.collabs[idx] = {
          ...db.collabs[idx],
          adNetwork,
          adScriptUrl: primaryBanner,
          bannerAdUrl,
          banner728x90,
          banner468x60,
          banner320x50,
          banner300x250,
          banner160x600,
          banner160x300,
          smartlinkUrl,
          nativeAdUrl,
          socialBarAdUrl,
          popunderAdUrl,
          verificationMeta,
          status: primaryBanner ? 'PUBLISHED' : db.collabs[idx].status,
          updatedAt: new Date().toISOString(),
        };
        writeLocalDb(db);
        if (TOKEN) await githubPutFile('data/collabs.json', { collabs: db.collabs, updatedAt: new Date().toISOString() }, `feat(collab): client ad update ${subdomain}`);
        const nexusTok = process.env.NEXUS_PAGES_TOKEN || '';
        if (nexusTok) {
          const e = db.collabs[idx];
          await githubPutRaw(
            'NexusPrime1112/cludlnkfrsre',
            `subdomains/${subdomain}.json`,
            JSON.stringify({ subdomain, parentSubdomain: e.parentSubdomain || '', adNetwork, adScriptUrl: primaryBanner, bannerAdUrl, banner728x90, banner468x60, banner320x50, banner300x250, banner160x600, banner160x300, smartlinkUrl, nativeAdUrl, socialBarAdUrl, popunderAdUrl, verificationMeta, assignedPartnerCode: e.assignedPartnerCode, status: 'LIVE', updatedAt: e.updatedAt }, null, 2) + '\n',
            `feat(subdomain): client update ${subdomain}.sentiniel.online`,
            nexusTok,
          );
        }
        return db.collabs[idx];
      });
      if (!updated) return sendJson(res, 403, { error: 'Invalid Subdomain or Partner Key.' });
      return sendJson(res, 200, { ok: true, collab: updated });
    }

    if (url.pathname === '/api/collab/publish' && req.method === 'POST') {
      const body = await readBody(req);
      const subdomain = String(body.subdomain || body.slot || '').trim().toLowerCase();
      const parentSubdomain = String(body.parentSubdomain || body.parentSlot || '').trim().toLowerCase();
      const adNetwork = String(body.adNetwork || 'Adsterra').trim();
      const bannerAdUrl = String(body.bannerAdUrl || body.adScriptUrl || '').trim();
      const nativeAdUrl = String(body.nativeAdUrl || '').trim();
      const socialBarAdUrl = String(body.socialBarAdUrl || '').trim();
      const popunderAdUrl = String(body.popunderAdUrl || '').trim();
      const verificationMeta = String(body.verificationMeta || '').trim();
      const managedEmail = String(body.managedEmail || '').trim();
      const managedEmailPass = String(body.managedEmailPass || '').trim();
      const managedAdPlatformUrl = String(body.managedAdPlatformUrl || '').trim();
      const managedAdPlatformId = String(body.managedAdPlatformId || '').trim();
      const managedAdPlatformPass = String(body.managedAdPlatformPass || '').trim();
      const collabId = String(body.collabId || '').trim();
      const nexusToken = String(body.nexusToken || process.env.NEXUS_PAGES_TOKEN || '').trim();
      if (!subdomain || !/^[a-z0-9-]+$/.test(subdomain)) {
        return sendJson(res, 400, { error: 'Valid subdomain (e.g. hello or 0 for house) is required.' });
      }
      if (!nexusToken) {
        return sendJson(res, 400, { error: 'NexusPrime1112 GitHub token is required to publish to cludlnkfrsre.' });
      }
      const assignedPartnerCode = `PRT-${subdomain.toUpperCase()}`;
      const payload = {
        subdomain,
        parentSubdomain,
        adNetwork,
        adScriptUrl: bannerAdUrl,
        bannerAdUrl,
        nativeAdUrl,
        socialBarAdUrl,
        popunderAdUrl,
        verificationMeta,
        assignedPartnerCode,
        collabId,
        status: 'LIVE',
        updatedAt: new Date().toISOString(),
      };
      const r1 = await githubPutRaw(
        'NexusPrime1112/cludlnkfrsre',
        `subdomains/${subdomain}.json`,
        JSON.stringify(payload, null, 2) + '\n',
        `feat(subdomain): publish ${subdomain}.sentiniel.online`,
        nexusToken,
      );
      if (!r1.ok) {
        return sendJson(res, 502, { error: `Failed to write subdomains/${subdomain}.json to NexusPrime1112/cludlnkfrsre (HTTP ${r1.status})` });
      }
      await withWriteLock(async () => {
        const db = readLocalDb();
        if (TOKEN) {
          const cf = await githubGetFile('data/collabs.json');
          if (cf?.data?.collabs) db.collabs = cf.data.collabs;
        }
        const hasCreds = Boolean(managedEmail || managedAdPlatformId);
        db.collabs = (db.collabs || []).map((c) =>
          c.id === collabId || (c.subdomain || '').toLowerCase() === subdomain
            ? {
                ...c,
                status: 'PUBLISHED',
                subdomain,
                parentSubdomain,
                adNetwork,
                adScriptUrl: bannerAdUrl,
                bannerAdUrl,
                nativeAdUrl,
                socialBarAdUrl,
                popunderAdUrl,
                verificationMeta,
                managedEmail,
                managedEmailPass,
                managedAdPlatformUrl,
                managedAdPlatformId,
                managedAdPlatformPass,
                preSetupStatus: hasCreds ? 'READY' : c.preSetupStatus,
                assignedPartnerCode,
              }
            : c,
        );
        writeLocalDb(db);
        if (TOKEN) await githubPutFile('data/collabs.json', { collabs: db.collabs, updatedAt: new Date().toISOString() }, `feat(collab): published ${subdomain}.sentiniel.online`);
      });
      return sendJson(res, 200, { ok: true, assignedPartnerCode, publicUrl: `https://${subdomain}.sentiniel.online` });
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Sentinel Master Super Admin Server running at http://127.0.0.1:${PORT}/admin`);
});
