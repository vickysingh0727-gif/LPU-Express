// LPU Express server (no npm packages needed). Run: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const RUNNER_KEY = process.env.RUNNER_KEY || 'runner123'; // Render par RUNNER_KEY env var set karo
const STEPS = ['Placed', 'Accepted', 'Picked up', 'On the way', 'Delivered'];
const orders = new Map();    // id -> order (restart par clear ho jayega)
const watchers = new Map();  // id -> Set of open live connections

const PAGES = {
  '/': 'index.html',
  '/runner': 'runner.html',
  '/runner.html': 'runner.html',
};

function send(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readBody(req, res, done) {
  let body = '';
  let tooBig = false;
  req.on('data', chunk => {
    if (tooBig) return;
    body += chunk;
    if (body.length > 5000) {
      tooBig = true;
      send(res, 413, { error: 'Request too large' });
    }
  });
  req.on('end', () => {
    if (tooBig) return;
    let data = {};
    try { data = JSON.parse(body || '{}') || {}; } catch { data = {}; }
    done(data);
  });
}

function isRunnerKey(k) {
  const a = Buffer.from(String(k || ''));
  const b = Buffer.from(RUNNER_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const text = v => String(v || '').trim().slice(0, 200);
const withStep = o => ({ ...o, stepName: STEPS[o.step] });
const publicView = ({ otp, ...rest }) => withStep(rest); // runner ko OTP nahi dikhega

function broadcast(id, order) {
  const msg = `data: ${JSON.stringify(withStep(order))}\n\n`;
  (watchers.get(id) || new Set()).forEach(w => w.write(msg));
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const id = url.searchParams.get('id');
  const runner = isRunnerKey(url.searchParams.get('key'));

  // Customer: order place karna
  if (req.method === 'POST' && url.pathname === '/api/orders') {
    return readBody(req, res, b => {
      const order = {
        id: crypto.randomUUID(),
        name: text(b.name), phone: text(b.phone), hostel: text(b.hostel),
        room: text(b.room), items: text(b.items),
        step: 0,
        otp: String(crypto.randomInt(1000, 10000)),
      };
      if (!order.name || !order.phone || !order.hostel || !order.room || !order.items) {
        return send(res, 400, { error: 'Fill in every field.' });
      }
      orders.set(order.id, order);
      send(res, 201, withStep(order)); // customer ko OTP milega
    });
  }

  // Customer: live tracking (Server-Sent Events)
  if (req.method === 'GET' && url.pathname === '/events') {
    const order = orders.get(id);
    if (!order) return send(res, 404, { error: 'Order not found' });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    res.write(`data: ${JSON.stringify(withStep(order))}\n\n`);
    if (!watchers.has(id)) watchers.set(id, new Set());
    watchers.get(id).add(res);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(heartbeat);
      watchers.get(id)?.delete(res);
    });
    return;
  }

  // Runner: saare active orders
  if (req.method === 'GET' && url.pathname === '/api/orders') {
    if (!runner) return send(res, 401, { error: 'Wrong runner key' });
    const list = [...orders.values()].map(publicView).reverse(); // naye upar
    return send(res, 200, list);
  }

  // Runner: order ka next step
  if (req.method === 'POST' && url.pathname === '/api/next') {
    if (!runner) return send(res, 401, { error: 'Wrong runner key' });
    return readBody(req, res, b => {
      const order = orders.get(id);
      if (!order) return send(res, 404, { error: 'Order not found' });
      if (order.step >= STEPS.length - 1) return send(res, 400, { error: 'Already delivered' });
      // Delivery se pehle (On the way -> Delivered) OTP zaroori hai
      if (order.step === STEPS.length - 2 && String(b.otp || '').trim() !== order.otp) {
        return send(res, 400, { error: 'Wrong OTP' });
      }
      order.step++;
      broadcast(id, order);
      send(res, 200, publicView(order));
    });
  }
// Logo
  if (req.method === 'GET' && url.pathname === '/lpu-logo.png') {
    const logo = path.join(__dirname, 'public', 'lpu-logo.png');
    return fs.readFile(logo, (err, data) => {
      if (err) return send(res, 404, { error: 'Logo not found' });
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(data);
    });
  }
  // Static pages (index.html, runner.html)
  if (req.method === 'GET' && PAGES[url.pathname]) {
    const file = path.join(__dirname, 'public', PAGES[url.pathname]);
    return fs.readFile(file, (err, data) => {
      if (err) return send(res, 500, { error: 'Page missing on server' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
  }

  send(res, 404, { error: 'Not found' });
}).listen(PORT, '0.0.0.0', () => console.log(`LPU Express running at http://0.0.0.0:${PORT}`));