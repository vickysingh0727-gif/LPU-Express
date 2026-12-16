// LPU Express server (no npm packages needed). Run: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const RUNNER_KEY = process.env.RUNNER_KEY || 'runner123'; // change before real use
const STEPS = ['Placed', 'Accepted', 'Picked up', 'On the way', 'Delivered'];
const orders = new Map();    // id -> order (cleared on restart)
const watchers = new Map();  // id -> open live connections

function send(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readBody(req, done) {
  let body = '';
  req.on('data', chunk => {
    body += chunk;
    if (body.length > 5000) req.destroy();
  });
  req.on('end', () => {
    try { done(JSON.parse(body) || {}); } catch { done({}); }
  });
}

const text = v => String(v || '').trim().slice(0, 200);
const publicView = ({ otp, ...rest }) => rest; // runner must not see the OTP

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const id = url.searchParams.get('id');
  const isRunner = url.searchParams.get('key') === RUNNER_KEY;

  if (req.method === 'POST' && url.pathname === '/api/orders') {
    return readBody(req, b => {
      const order = {
        id: crypto.randomUUID(),
        name: text(b.name), phone: text(b.phone), hostel: text(b.hostel),
        room: text(b.room), items: text(b.items),
        step: 0,
        otp: String(crypto.randomInt(1000, 10000))
      };
      if (!order.name || !order.phone || !order.hostel || !order.room || !order.items) {
        return send(res, 400, { error: 'Fill in every field.' });
      }
      orders.set(order.id, order);
      send(res, 201, order);
    });
  }

  // Live tracking using Server-Sent Events
  if (url.pathname === '/events') {
    const order = orders.get(id);
    if (!order) return send(res, 404, { error: 'Order not found' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write(`data: ${JSON.stringify(order)}\n\n`);
    if (!watchers.has(id)) watchers.set(id, new Set());
    watchers.get(id).add(res);
    req.on('close', () => watchers.get(id).delete(res));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/orders') {
    if (!isRunner) return send(res, 401, { error: 'Wrong runner key' });
    return send(res, 200, [...orders.values()].map(publicView));
  }

  if (req.method === 'POST' && url.pathname === '/api/next') {
    if (!isRunner) return send(res, 401, { error: 'Wrong runner key' });
    return readBody(req, b => {
      const order = orders.get(id);
      if (!order || order.step >= STEPS.length - 1) return send(res, 400, { error: 'Cannot update' });
      if (order.step === STEPS.length - 2 && b.otp !== order.otp) {
        return send(res, 400, { error: 'Wrong OTP' });
      }
      order.step++;
      (watchers.get(id) || []).forEach(w => w.write(`data: ${JSON.stringify(order)}\n\n`));
      send(res, 200, publicView(order));
    });
  }

  const pages = { '/': 'index.html', '/runner': 'runner.html' };
  if (pages[url.pathname]) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'public', pages[url.pathname])));
  }
  send(res, 404, { error: 'Not found' });
}).listen(PORT, "0.0.0.0", () => console.log(`LPU Express running at http://0.0.0.0:${PORT}`));
