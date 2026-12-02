const http = require('node:http');
const { readFile } = require('node:fs/promises');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
function openSQLite() {
  const { DatabaseSync } = require('node:sqlite');
  const dataDir = process.env.LAUNDRY_DATA_DIR || path.join(__dirname, 'data');
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'laundry.sqlite'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      paise INTEGER NOT NULL CHECK(paise > 0)
    )
  `);
  const daily = db.prepare('SELECT date, SUM(paise) AS paise FROM payments GROUP BY date ORDER BY date DESC');
  const insert = db.prepare('INSERT INTO payments VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING');
  const find = db.prepare('SELECT date, paise FROM payments WHERE id = ?');
  const clear = db.prepare('DELETE FROM payments');
  return {
    days: () => daily.all(),
    add(id, date, paise) {
      if (insert.run(id, date, paise).changes) return 201;
      const saved = find.get(id);
      return saved?.date === date && saved.paise === paise ? 200 : 409;
    },
    clear: () => clear.run()
  };
}

function openMongo(uri) {
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  const payments = client.db(process.env.MONGODB_DB || 'laundry').collection('laundry_payments');
  return {
    days: () => payments.aggregate([
      { $group: { _id: '$date', paise: { $sum: '$paise' } } },
      { $sort: { _id: -1 } },
      { $project: { _id: 0, date: '$_id', paise: 1 } }
    ]).toArray(),
    async add(id, date, paise) {
      try {
        await payments.insertOne({ _id: id, date, paise });
        return 201;
      } catch (error) {
        if (error.code !== 11000) throw error;
        const saved = await payments.findOne({ _id: id });
        return saved?.date === date && saved.paise === paise ? 200 : 409;
      }
    },
    clear: () => payments.deleteMany({})
  };
}

let store;
const mongoUri = process.env.MONGODB_URI?.trim();

function mongoIssue(error) {
  if (error.name === 'MongoParseError' || error.name === 'MongoInvalidArgumentError' ||
      ['ENOTFOUND', 'ENODATA', 'EBADNAME'].includes(error.code)) return 'database_configuration';
  if ([13, 18, 8000].includes(error.code)) return 'database_access_denied';
  if (error.name === 'MongoServerSelectionError' || error.name === 'MongoNetworkError') {
    return 'database_unreachable';
  }
  return 'database_error';
}

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/sw.js', ['sw.js', 'text/javascript; charset=utf-8']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ['/icon-192.png', ['icon-192.png', 'image/png']],
  ['/icon-512.png', ['icon-512.png', 'image/png']]
]);

async function ledger() {
  const days = await store.days();
  return { days, total: days.reduce((sum, day) => sum + day.paise, 0) };
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function addPayment(req, res) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) return json(res, 413, { error: 'invalid' });
  }
  let payment;
  try {
    payment = JSON.parse(body);
  } catch {
    return json(res, 400, { error: 'invalid' });
  }
  const { id, date, paise } = payment ?? {};
  const parsed = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? new Date(date + 'T00:00:00Z') : new Date(NaN);
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) ||
      !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date ||
      !Number.isInteger(paise) || paise < 1 || paise > 9999999999) {
    return json(res, 400, { error: 'invalid' });
  }
  const status = await store.add(id, date, paise);
  if (status === 409) return json(res, status, { error: 'conflict' });
  json(res, status, await ledger());
}

async function handleRequest(req, res) {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/api/ledger') {
      store ??= mongoUri ? openMongo(mongoUri) : openSQLite();
      if (req.method === 'GET') return json(res, 200, await ledger());
      if (req.method === 'POST') return await addPayment(req, res);
      if (req.method === 'DELETE') {
        await store.clear();
        return json(res, 200, await ledger());
      }
    }
    const file = files.get(pathname);
    if (req.method !== 'GET' || !file) return json(res, 404, { error: 'not_found' });
    const [filename, type] = file;
    const content = await readFile(path.join(__dirname, 'public', filename));
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(content);
  } catch (error) {
    if (mongoUri && req.url?.split('?')[0] === '/api/ledger' && !res.headersSent) {
      const issue = mongoIssue(error);
      console.error(`Laundry database request failed: ${issue}`);
      return json(res, 503, { error: issue });
    }
    console.error(error);
    if (!res.headersSent) json(res, 500, { error: 'server_error' });
    else res.end();
  }
}

if (require.main === module) {
  const server = http.createServer(handleRequest);
  server.listen(Number(process.env.PORT || 3000), process.env.LAUNDRY_HOST || '127.0.0.1', () => {
    const { address, port } = server.address();
    console.log(`Laundry ledger running at http://${address}:${port}`);
  });
}

module.exports = handleRequest;
