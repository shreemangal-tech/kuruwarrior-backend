"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const WebSocket = require("ws");

test("room reconnect requires a private role token and expires abandoned rooms", { timeout: 30000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kuru-reconnect-"));
  const child = spawn(process.execPath, [path.join(__dirname, "../server.js")], {
    env: { ...process.env, PORT: "0", DATABASE_URL: "", DATA_DIR: dir },
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true
  });
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    if (child.exitCode === null) {
      const exited = new Promise(resolve => child.once("exit", resolve));
      child.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const port = await new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", data => {
      output += data;
      const match = output.match(/http:\/\/0\.0\.0\.0:(\d+)/);
      if (match) resolve(Number(match[1]));
    });
    child.once("error", reject);
    child.once("exit", code => reject(new Error("Backend exited " + code)));
  });
  const connect = async (query, options) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`, options);
    sockets.push(ws);
    const packets = [];
    ws.on("message", raw => packets.push(JSON.parse(raw.toString())));
    ws.next = async type => {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const index = packets.findIndex(packet => packet.type === type);
        if (index >= 0) return packets.splice(index, 1)[0];
        if (ws.readyState === WebSocket.CLOSED) throw new Error("Socket closed while waiting for " + type);
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error("Missing packet " + type);
    };
    await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
    return ws;
  };
  const rejected = async query => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`);
    sockets.push(socket);
    const code = await new Promise((resolve, reject) => { socket.once("close", resolve); socket.once("error", reject); });
    assert.equal(code, 1008);
  };
  const host = await connect("room=TOKEN&role=host");
  const hostSession = await host.next("room_session");
  assert.match(hostSession.reconnectToken, /^[a-f0-9]{64}$/);
  const guest = await connect("room=TOKEN&role=join");
  const guestSession = await guest.next("room_session");
  assert.notEqual(guestSession.reconnectToken, hostSession.reconnectToken);
  await rejected("room=TOKEN&role=host&rejoin=1");
  await rejected("room=TOKEN&role=host&rejoin=1&reconnectToken=" + guestSession.reconnectToken);
  assert.equal(host.readyState, WebSocket.OPEN);

  // A credentialed replacement can reclaim its own occupied role without dropping the rival.
  const replacement = await connect("room=TOKEN&role=host&rejoin=1", {
    headers: { "X-Room-Reconnect-Token": hostSession.reconnectToken }
  });
  await replacement.next("peer_reconnected");
  await guest.next("peer_reconnected");
  assert.equal(guest.readyState, WebSocket.OPEN);

  replacement.terminate();
  await guest.next("peer_reconnecting");
  // A vacant role stays reserved during the grace period, even without rejoin=1.
  await rejected("room=TOKEN&role=host");
  await rejected("room=TOKEN&role=host&rejoin=1");
  const resumed = await connect("room=TOKEN&role=host&rejoin=1&reconnectToken=" + hostSession.reconnectToken);
  await resumed.next("peer_reconnected");
  await guest.next("peer_reconnected");
  const guestClosed = new Promise(resolve => guest.once("close", resolve));
  resumed.send(JSON.stringify({ type: "leave" }));
  assert.equal(await guestClosed, 1000);

  // Matchmade players receive distinct credentials for their assigned roles as well.
  const a = await connect("mode=matchmake&level=2");
  const b = await connect("mode=matchmake&level=2");
  a.send(JSON.stringify({ type: "hello", proto: 2 }));
  b.send(JSON.stringify({ type: "hello", proto: 2 }));
  const aSession = await a.next("room_session");
  const bSession = await b.next("room_session");
  assert.equal(aSession.room, bSession.room);
  assert.notEqual(aSession.reconnectToken, bSession.reconnectToken);
  const aMatched = await a.next("matched");
  assert.equal(aMatched.reconnectToken, undefined);
  a.send(JSON.stringify({ type: "leave" }));
  await b.next("disconnected");

  const expiringHost = await connect("room=EXPRY&role=host");
  await expiringHost.next("room_session");
  const expiringGuest = await connect("room=EXPRY&role=join");
  await expiringGuest.next("room_session");
  expiringHost.terminate();
  await expiringGuest.next("peer_reconnecting");
  await expiringGuest.next("disconnected");
  const stats = await fetch(`http://127.0.0.1:${port}/api/rooms/stats`).then(r => r.json());
  assert.equal(stats.activeRooms, 0);
});
