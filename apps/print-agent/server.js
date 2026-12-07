'use strict';
// POS Print Agent
// Runs on each cashier PC. Your web POS sends bills and orders as JSON to
// http://127.0.0.1:7777 and the agent prints them instantly (no print dialog)
// on USB, network (LAN/Wi-Fi) or Bluetooth ESC/POS thermal printers.
//
// - Customer bills with logo, optional QR, automatic cash drawer
// - KOT / BOT tickets routed to kitchen and bar printers
// - Print queue saved to disk: if a printer is offline or out of paper, jobs
//   wait and print automatically when it is back (even after a PC restart)
// - Reprints from history
// - X / shift-close / Z reports

const http = require('http');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { buildBill, buildKot, buildReport, buildTest, buildDrawer } = require('./escpos');
const { loadLogo } = require('./image');

const VERSION = '2.1.0';
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const PORT = config.port || 7777;
const printers = config.printers || {};
const stations = config.stations || {};
const shop = config.shop || {};
const RETRY_MS = ((config.queue || {}).retryEverySeconds || 5) * 1000;
const GIVE_UP_MS = ((config.queue || {}).giveUpAfterMinutes || 120) * 60000;
const WAIT_MS = ((config.queue || {}).waitForPrintSeconds || 4) * 1000;
const HISTORY = (config.queue || {}).keepHistory || 500;
const DATA_DIR = path.join(__dirname, 'data');
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json');
const allowedOrigins = new Set([
  ...(config.allowedOrigins || []),
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`,
]);

fs.mkdirSync(DATA_DIR, { recursive: true });

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function httpError(status, message, code) {
  const e = new Error(message);
  e.status = status;
  if (code) e.code = code;
  return e;
}

// =====================================================================
// Logo
// =====================================================================

const logoCache = new Map();
function getLogo(opts) {
  const l = shop.logo;
  if (!l || !l.file) return null;
  const dots = (opts.width || 48) * 12; // printable dots: 48 cols -> 576, 42 -> 504, 32 -> 384
  const w = Math.min(l.width || 384, dots);
  if (!logoCache.has(w)) {
    try {
      logoCache.set(w, loadLogo(path.resolve(__dirname, l.file), w, l));
    } catch (err) {
      log(`Logo not printed (${l.file}): ${err.message}`);
      logoCache.set(w, null);
    }
  }
  return logoCache.get(w);
}

// =====================================================================
// Sending bytes to printers
// =====================================================================

// Network printer: raw TCP to port 9100. Before printing, asks the printer
// for its paper status (DLE EOT 4) so an empty roll keeps the job in the queue.
function sendNetwork(p, data, { skipPaperCheck = false } = {}) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: p.host, port: p.port || 9100 });
    let settled = false;
    const done = err => {
      if (settled) return;
      settled = true;
      if (err) { sock.destroy(); reject(err); } else resolve();
    };
    sock.setTimeout(p.timeoutMs || 5000);
    sock.on('timeout', () => done(httpError(504, `Printer at ${p.host} did not respond`, 'OFFLINE')));
    sock.on('error', err => done(httpError(502, `Printer at ${p.host} is unreachable (${err.code || err.message})`, 'OFFLINE')));

    const write = () => {
      sock.end(data, () => {
        sock.setTimeout(0);
        done();
        setTimeout(() => sock.destroy(), 2000).unref();
      });
    };

    sock.on('connect', () => {
      if (skipPaperCheck || p.checkPaper === false) return write();
      let answered = false;
      const onData = b => {
        if (answered) return;
        answered = true;
        clearTimeout(timer);
        sock.removeListener('data', onData);
        sock.resume();
        const s = b[0];
        // Valid status byte has bits 1 and 4 set; bits 5+6 = paper end.
        if ((s & 0x93) === 0x12 && (s & 0x60) === 0x60) {
          done(httpError(507, `Printer at ${p.host} is out of paper`, 'PAPER_OUT'));
        } else {
          write();
        }
      };
      // Printers that don't answer status requests are printed to anyway.
      const timer = setTimeout(() => {
        if (answered) return;
        answered = true;
        sock.removeListener('data', onData);
        sock.resume();
        write();
      }, 800);
      sock.on('data', onData);
      sock.write(Buffer.from([0x10, 0x04, 0x04]));
    });
  });
}

// USB printer: write raw bytes to the Windows printer share (\\localhost\POS80)
// or to a device file (/dev/usb/lp0 on Linux).
async function sendShared(p, data) {
  try {
    await fs.promises.writeFile(p.path, data);
  } catch (err) {
    if (process.platform === 'win32') {
      try {
        return await copyToShare(p.path, data); // classic "copy /b file \\localhost\POS80"
      } catch (e2) {
        throw httpError(502, `Cannot print to ${p.path}: ${e2.message}`, 'OFFLINE');
      }
    }
    throw httpError(502, `Cannot write to ${p.path}: ${err.message}`, 'OFFLINE');
  }
}

function copyToShare(target, data) {
  const tmp = path.join(os.tmpdir(), `pos-${Date.now()}-${Math.random().toString(36).slice(2)}.bin`);
  fs.writeFileSync(tmp, data);
  return new Promise((resolve, reject) => {
    execFile('cmd.exe', ['/c', 'copy', '/b', tmp, target], { windowsHide: true, timeout: 10000 }, (err, stdout, stderr) => {
      fs.unlink(tmp, () => {});
      if (err) reject(new Error((stderr || stdout || err.message).trim()));
      else resolve();
    });
  });
}

// Bluetooth printer: once paired, Windows exposes it as a virtual COM port (e.g. COM5).
// On Linux, bind it to /dev/rfcomm0.
function serialPath(port) {
  const s = String(port || '');
  return /^COM\d+$/i.test(s) ? `\\\\.\\${s.toUpperCase()}` : s;
}

function withTimeout(promise, ms, message) {
  let t;
  const timeout = new Promise((_, reject) => {
    t = setTimeout(() => reject(httpError(504, message, 'OFFLINE')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

function sendSerial(p, data) {
  return withTimeout(
    sendShared({ path: serialPath(p.port) }, data),
    p.timeoutMs || 10000,
    `Bluetooth printer on ${p.port} did not respond (is it on, paired and in range?)`
  );
}

function sendRaw(name, data, options) {
  const p = printers[name];
  if (!p) throw httpError(400, `Unknown printer "${name}"`);
  if (p.type === 'network') return sendNetwork(p, data, options);
  if (p.type === 'bluetooth' || p.type === 'serial') return sendSerial(p, data);
  return sendShared(p, data);
}

// =====================================================================
// Jobs, queue and history
// =====================================================================

const jobs = new Map();      // id -> job (oldest first)
const pending = {};          // printer -> [job ids waiting, in order]
const printerState = {};     // printer -> { lastOkAt, lastError, lastErrorAt }
const waiters = new Map();   // job id -> [resolve]
const wakers = {};           // printer -> wake function for the retry sleep
const running = {};          // printer -> worker running?

function isOpen(job) {
  return job.status === 'queued' || job.status === 'printing';
}

function loadJobs() {
  try {
    const list = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8'));
    for (const j of list) {
      jobs.set(j.id, j);
      if (isOpen(j)) {
        j.status = 'queued';
        (pending[j.printer] ||= []).push(j.id);
      }
    }
    const waiting = Object.values(pending).reduce((s, q) => s + q.length, 0);
    log(`Loaded ${jobs.size} jobs from history (${waiting} waiting to print)`);
  } catch (err) {
    if (err.code !== 'ENOENT') log('Could not read job history:', err.message);
  }
}

function trimHistory() {
  let excess = jobs.size - HISTORY;
  if (excess <= 0) return;
  for (const [id, j] of jobs) {
    if (excess <= 0) break;
    if (!isOpen(j)) { jobs.delete(id); excess--; }
  }
}

function saveNow() {
  trimHistory();
  const tmp = JOBS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify([...jobs.values()]));
  fs.renameSync(tmp, JOBS_FILE);
}

let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { saveNow(); } catch (err) { log('Could not save job history:', err.message); }
  }, 150);
}

function jobView(j) {
  return {
    id: j.id, kind: j.kind, printer: j.printer, ref: j.ref, status: j.status,
    attempts: j.attempts, error: j.error, createdAt: j.createdAt, printedAt: j.printedAt,
    reprintOf: j.reprintOf || undefined,
  };
}

function render(job) {
  const opts = printers[job.printer] || {};
  const p = job.payload;
  const reprint = !!job.reprintOf;
  if (job.kind === 'bill') {
    const copies = Math.min(Math.max(Number(p.copies) || 1, 1), 5);
    const parts = [];
    for (let i = 0; i < copies; i++) {
      parts.push(buildBill(p.bill, shop, opts, {
        reprint,
        logo: getLogo(opts),
        openDrawer: i === 0 && job.openDrawer && !job.drawerDone,
      }));
    }
    return Buffer.concat(parts);
  }
  if (job.kind === 'kot') return buildKot(p.order, p.items, p.title, opts, { reprint });
  if (job.kind === 'report') return buildReport(p.report, shop, opts, { reprint });
  if (job.kind === 'test') return buildTest(job.printer, opts, getLogo(opts));
  if (job.kind === 'drawer') return buildDrawer(opts);
  throw new Error('Unknown job kind ' + job.kind);
}

function createJob({ id, kind, printer, payload, ref, openDrawer = false, reprintOf = null }) {
  if (!printers[printer]) {
    throw httpError(400, `Unknown printer "${printer}". Known: ${Object.keys(printers).join(', ')}`);
  }
  if (id != null) {
    id = String(id);
    if (id.length > 120) throw httpError(400, 'id is too long');
    // Same id sent again (e.g. the web app retried): don't print twice.
    if (jobs.has(id)) return jobs.get(id);
  }
  const job = {
    id: id || crypto.randomUUID(),
    kind, printer, payload, ref: ref || '',
    status: 'queued', attempts: 0, error: null,
    createdAt: Date.now(), printedAt: null,
    openDrawer: !!openDrawer, drawerDone: false,
    reprintOf,
  };
  jobs.set(job.id, job);
  (pending[printer] ||= []).push(job.id);
  save();
  kick(printer);
  return job;
}

function notify(job) {
  const list = waiters.get(job.id);
  if (!list) return;
  waiters.delete(job.id);
  list.forEach(fn => fn());
}

// Wait until the job printed, or an attempt failed, or WAIT_MS passed.
function waitFor(job) {
  if (!isOpen(job) || (job.status === 'queued' && job.attempts > 0)) return Promise.resolve();
  return new Promise(resolve => {
    const t = setTimeout(resolve, WAIT_MS);
    const list = waiters.get(job.id) || [];
    list.push(() => { clearTimeout(t); resolve(); });
    waiters.set(job.id, list);
  });
}

function sleep(printer, ms) {
  return new Promise(resolve => {
    const t = setTimeout(resolve, ms);
    wakers[printer] = () => { clearTimeout(t); resolve(); };
  });
}

function wake(printer) {
  if (wakers[printer]) wakers[printer]();
}

function kick(printer) {
  if (running[printer]) return wake(printer);
  running[printer] = true;
  work(printer)
    .catch(err => log('Queue error', printer, err.message))
    .finally(() => {
      running[printer] = false;
      if ((pending[printer] || []).length) setTimeout(() => kick(printer), RETRY_MS).unref();
    });
}

// One worker per printer, so jobs print in order and never mix on the paper.
async function work(printer) {
  const q = (pending[printer] ||= []);
  while (q.length) {
    const job = jobs.get(q[0]);
    if (!job || !isOpen(job)) { q.shift(); continue; }

    job.status = 'printing';
    job.attempts++;
    try {
      await sendRaw(printer, render(job));
      job.status = 'printed';
      job.printedAt = Date.now();
      job.error = null;
      if (job.openDrawer) job.drawerDone = true;
      q.shift();
      printerState[printer] = { ...printerState[printer], lastOkAt: Date.now(), lastError: null };
      log(`printed ${job.kind} ${job.ref} -> ${printer}${job.attempts > 1 ? ` (after ${job.attempts} tries)` : ''}${job.reprintOf ? ' [reprint]' : ''}`);
    } catch (err) {
      job.error = err.message;
      printerState[printer] = { ...printerState[printer], lastError: err.message, lastErrorAt: Date.now() };
      if (job.status === 'cancelled') { // cancelled while we were trying
        q.shift();
        save();
        notify(job);
        continue;
      }

      // Out of paper but the drawer must still open for the cashier to give change.
      if (err.code === 'PAPER_OUT' && job.openDrawer && !job.drawerDone) {
        try {
          await sendRaw(printer, buildDrawer(printers[printer]), { skipPaperCheck: true });
          job.drawerDone = true;
        } catch { /* ignore */ }
      }

      if (Date.now() - job.createdAt > GIVE_UP_MS) {
        job.status = 'failed';
        q.shift();
        log(`GAVE UP ${job.kind} ${job.ref} -> ${printer}: ${err.message}`);
      } else {
        job.status = 'queued';
        if (job.attempts === 1 || job.attempts % 12 === 0) {
          log(`waiting ${job.kind} ${job.ref} -> ${printer}: ${err.message} (will retry)`);
        }
      }
    }
    save();
    notify(job);
    if (job.status === 'queued') await sleep(printer, RETRY_MS);
  }
}

// =====================================================================
// Request handlers
// =====================================================================

function shouldOpenDrawer(bill, opts) {
  if (bill.openDrawer === true || bill.openDrawer === false) return bill.openDrawer;
  const mode = opts.cashDrawer || 'off';
  if (mode === 'always') return true;
  if (mode === 'cash') return /cash/i.test(String(bill.paymentMethod || ''));
  return false;
}

async function respond(res, list) {
  await Promise.all(list.map(waitFor));
  const views = list.map(jobView);
  const printed = views.every(v => v.status === 'printed');
  const failed = views.find(v => v.status === 'failed');
  if (printed) return reply(res, 200, { ok: true, status: 'printed', jobs: views });
  const notPrinted = views.filter(v => v.status !== 'printed');
  const reasons = [...new Set(notPrinted.map(v => v.error || (printerState[v.printer] || {}).lastError).filter(Boolean))];
  reply(res, 202, {
    ok: false,
    status: failed ? 'failed' : 'queued',
    message: (reasons.length ? reasons.join('; ') + '. ' : 'Printing is taking longer than usual. ')
      + (failed
        ? 'Some tickets could not be printed - retry them from the queue.'
        : 'The ticket is saved and will print automatically when the printer is ready.'),
    jobs: views,
  });
}

function handlePrint(body) {
  const bill = body.bill;
  if (!bill || !Array.isArray(bill.items)) throw httpError(400, 'Send { bill: { items: [...] } }');
  const printer = body.printer || config.billPrinter || Object.keys(printers)[0];
  const opts = printers[printer] || {};
  return [createJob({
    id: body.id,
    kind: 'bill',
    printer,
    payload: { bill, copies: body.copies },
    ref: bill.billNo ? 'Bill ' + bill.billNo : 'Bill',
    openDrawer: shouldOpenDrawer(bill, opts),
  })];
}

// One order -> one ticket per station (KOT to kitchen, BOT to bar, ...)
function handleOrder(body) {
  const order = body.order;
  if (!order || !Array.isArray(order.items) || !order.items.length) {
    throw httpError(400, 'Send { order: { orderNo, table, items: [{ name, qty, station }] } }');
  }
  const defaultStation = config.defaultStation || Object.keys(stations)[0];
  const groups = {};
  for (const it of order.items) {
    const st = it.station || defaultStation;
    if (!stations[st]) {
      throw httpError(400, `Unknown station "${st}" for item "${it.name}". Known: ${Object.keys(stations).join(', ')}`);
    }
    (groups[st] ||= []).push(it);
  }
  const { items, ...head } = order;
  return Object.entries(groups).map(([st, list]) => createJob({
    id: body.id != null ? `${body.id}:${st}` : undefined,
    kind: 'kot',
    printer: stations[st].printer,
    payload: { order: head, items: list, title: stations[st].title || st.toUpperCase(), station: st },
    ref: `${stations[st].title || st} ${order.orderNo ?? ''}`.trim(),
  }));
}

// X / SHIFT / Z report, printed on the bill printer by default
function handleReport(body) {
  const report = body.report;
  if (!report || typeof report !== 'object') throw httpError(400, 'Send { report: { type: "X" | "SHIFT" | "Z", ... } }');
  const type = String(report.type || 'X').toUpperCase();
  if (!['X', 'SHIFT', 'Z'].includes(type)) throw httpError(400, 'report.type must be X, SHIFT or Z');
  return [createJob({
    id: body.id,
    kind: 'report',
    printer: body.printer || config.billPrinter || Object.keys(printers)[0],
    payload: { report: { ...report, type } },
    ref: `${type} report${report.reportNo ? ' ' + report.reportNo : ''}`,
  })];
}

function handleReprint(body) {
  const originals = [...jobs.values()].filter(j => !j.reprintOf);
  let src = [];
  if (body.jobId) {
    const j = jobs.get(String(body.jobId));
    if (j) src = [j];
  } else if (body.billNo != null) {
    const match = originals.filter(j => j.kind === 'bill' && String(j.payload.bill.billNo) === String(body.billNo));
    if (match.length) src = [match[match.length - 1]];
  } else if (body.orderNo != null) {
    src = originals.filter(j => j.kind === 'kot'
      && String(j.payload.order.orderNo) === String(body.orderNo)
      && (!body.station || j.payload.station === body.station));
  } else if (body.reportNo != null) {
    const match = originals.filter(j => j.kind === 'report' && String(j.payload.report.reportNo) === String(body.reportNo));
    if (match.length) src = [match[match.length - 1]];
  } else {
    throw httpError(400, 'Send { billNo } or { orderNo, station? } or { reportNo } or { jobId }');
  }
  src = src.filter(j => j.kind === 'bill' || j.kind === 'kot' || j.kind === 'report');
  if (!src.length) throw httpError(404, 'Not found in print history');
  return src.map(j => createJob({
    kind: j.kind,
    printer: body.printer || j.printer,
    payload: j.payload,
    ref: j.ref,
    reprintOf: j.id, // reprints never open the cash drawer
  }));
}

function health() {
  const out = {};
  for (const [name, p] of Object.entries(printers)) {
    const st = printerState[name] || {};
    out[name] = {
      type: p.type || 'shared',
      waiting: (pending[name] || []).filter(id => isOpen(jobs.get(id) || {})).length,
      lastOkAt: st.lastOkAt || null,
      lastError: st.lastError || null,
      lastErrorAt: st.lastErrorAt || null,
    };
  }
  return { ok: true, version: VERSION, printers: out, stations: Object.keys(stations), billPrinter: config.billPrinter };
}

// =====================================================================
// HTTP server
// =====================================================================

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 1e6) { reject(httpError(413, 'Body too large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(httpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  const originOk = !origin || allowedOrigins.has('*') || allowedOrigins.has(origin);

  if (origin && originOk) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  // Only your POS web app may print on this PC.
  if (!originOk) return reply(res, 403, { error: 'Origin not allowed: ' + origin });
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (req.method === 'GET') {
      if (p === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return fs.createReadStream(path.join(__dirname, 'test.html')).pipe(res);
      }
      if (p === '/health') return reply(res, 200, health());
      if (p === '/sample-reports.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return fs.createReadStream(path.join(__dirname, 'sample-reports.json')).pipe(res);
      }
      if (p === '/jobs') {
        const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 500);
        const status = url.searchParams.get('status');
        let list = [...jobs.values()];
        if (status) list = list.filter(j => j.status === status);
        return reply(res, 200, { jobs: list.slice(-limit).reverse().map(jobView) });
      }
      return reply(res, 404, { error: 'Not found' });
    }

    if (req.method !== 'POST') return reply(res, 405, { error: 'Method not allowed' });

    // Requiring JSON forces a browser preflight, so the origin check always applies.
    if (!(req.headers['content-type'] || '').includes('application/json')) {
      return reply(res, 415, { error: 'Content-Type must be application/json' });
    }
    const body = await readJson(req);

    if (p === '/print') return await respond(res, handlePrint(body));
    if (p === '/order') return await respond(res, handleOrder(body));
    if (p === '/report') return await respond(res, handleReport(body));
    if (p === '/reprint') return await respond(res, handleReprint(body));
    if (p === '/drawer' || p === '/test') {
      const printer = body.printer || config.billPrinter || Object.keys(printers)[0];
      const job = createJob({ id: body.id, kind: p.slice(1), printer, payload: {}, ref: p === '/drawer' ? 'Drawer' : 'Test page' });
      return await respond(res, [job]);
    }

    const m = p.match(/^\/jobs\/([^/]+)\/(retry|cancel)$/);
    if (m) {
      const job = jobs.get(decodeURIComponent(m[1]));
      if (!job) return reply(res, 404, { error: 'Job not found' });
      if (m[2] === 'cancel') {
        if (isOpen(job)) {
          job.status = 'cancelled';
          save();
          wake(job.printer); // let the next ticket go
          log(`cancelled ${job.kind} ${job.ref}`);
        }
        return reply(res, 200, { ok: true, job: jobView(job) });
      }
      // retry: put a failed/cancelled job back in the queue, or retry a waiting one now
      if (!isOpen(job)) {
        if (job.status === 'printed') return reply(res, 400, { error: 'Already printed - use /reprint instead' });
        job.status = 'queued';
        job.createdAt = Date.now();
        (pending[job.printer] ||= []).push(job.id);
        save();
      }
      kick(job.printer);
      return reply(res, 200, { ok: true, job: jobView(job) });
    }

    return reply(res, 404, { error: 'Not found' });
  } catch (err) {
    if (!err.status || err.status >= 500) log('ERROR', err.message);
    reply(res, err.status || 500, { error: err.message });
  }
});

// =====================================================================
// Start
// =====================================================================

for (const [st, s] of Object.entries(stations)) {
  if (!printers[s.printer]) log(`WARNING: station "${st}" uses unknown printer "${s.printer}"`);
}
if (config.billPrinter && !printers[config.billPrinter]) log(`WARNING: billPrinter "${config.billPrinter}" is not in printers`);
if (shop.logo && shop.logo.file) {
  const logo = getLogo(printers[config.billPrinter] || {});
  if (logo) log(`Logo loaded: ${shop.logo.file} (${logo.width}x${logo.height} dots)`);
}

loadJobs();

function shutdown() {
  try { saveNow(); } catch { /* ignore */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.on('error', err => {
  if (err.code === 'EADDRINUSE') log(`Port ${PORT} is already in use - is the agent already running?`);
  else log('Server error:', err.message);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  log(`POS Print Agent ${VERSION} listening on http://127.0.0.1:${PORT}`);
  log('Printers:', Object.entries(printers).map(([n, p]) => `${n} (${p.type || 'shared'})`).join(', ') || '(none configured)');
  log('Stations:', Object.entries(stations).map(([s, v]) => `${s} -> ${v.printer} [${v.title || s}]`).join(', ') || '(none)');
  Object.keys(pending).forEach(kick);
});
