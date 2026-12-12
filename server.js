const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ["GET", "POST"] },
  pingInterval: 25000,
  pingTimeout: 20000
});

const PORT = process.env.PORT || 10000;
const rooms = new Map();

app.use(express.static("public"));
app.get("/health", (_req, res) => res.json({ ok: true, rooms: rooms.size }));
app.get("/api/rooms", (_req, res) => {
  res.json([...rooms.entries()].map(([code, r]) => ({
    code, players: r.players.size, started: r.started
  })));
});

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from(crypto.randomBytes(5), b => chars[b % chars.length]).join("");
  } while (rooms.has(code));
  return code;
}
function publicRoom(room) {
  return {
    code: room.code,
    players: [...room.players.values()].map(p => ({
      id: p.id, name: p.name, seat: p.seat, connected: true
    })),
    started: room.started
  };
}
function sendRoom(room) {
  io.to(room.code).emit("room:update", publicRoom(room));
}

io.on("connection", socket => {
  socket.on("room:create", ({ name } = {}, ack = () => {}) => {
    if (getRoom(socket)) return ack({ ok: false, error: "이미 다른 방에 입장해 있습니다." });
    const code = makeCode();
    const room = {
      code, hostId: socket.id, started: false,
      players: new Map(),
      state: null,
      createdAt: Date.now()
    };
    room.players.set(socket.id, {
      id: socket.id, name: cleanName(name), seat: 0
    });
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;
    socket.data.seat = 0;
    ack({ ok: true, code, seat: 0, room: publicRoom(room) });
    sendRoom(room);
  });

  socket.on("room:join", ({ code, name } = {}, ack = () => {}) => {
    code = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5);
    const room = rooms.get(code);
    if (getRoom(socket)) return ack({ ok: false, error: "이미 다른 방에 입장해 있습니다." });
    if (!room) return ack({ ok: false, error: "방을 찾을 수 없습니다." });
    if (room.players.size >= 2) return ack({ ok: false, error: "방이 가득 찼습니다." });
    if (room.players.has(socket.id)) return ack({ ok: false, error: "이미 입장했습니다." });

    const seat = room.players.size;
    room.players.set(socket.id, {
      id: socket.id, name: cleanName(name), seat
    });
    socket.join(code);
    socket.data.roomCode = code;
    socket.data.seat = seat;
    ack({ ok: true, code, seat, room: publicRoom(room), state: room.state });
    sendRoom(room);
  });

  socket.on("game:start", (_payload, ack = () => {}) => {
    const room = getRoom(socket);
    if (!room) return ack({ ok: false, error: "먼저 방에 입장하세요." });
    if (socket.id !== room.hostId) return ack({ ok: false, error: "방장만 시작할 수 있습니다." });
    if (room.players.size !== 2) return ack({ ok: false, error: "친구가 입장해야 시작할 수 있습니다." });
    room.started = true;
    io.to(room.code).emit("game:started", { room: publicRoom(room) });
    ack({ ok: true });
    sendRoom(room);
  });

  // Host is authoritative: only the host may publish the complete game state.
  socket.on("game:state", state => {
    const room = getRoom(socket);
    if (!room || socket.id !== room.hostId || !room.started) return;
    if (!state || typeof state !== "object") return;
    let serialized;
    try { serialized = JSON.stringify(state); } catch { return; }
    if (serialized.length > 64000) return;
    room.state = state;
    socket.to(room.code).emit("game:state", state);
  });

  // Clients submit intents; the host validates/applies them in its game logic.
  socket.on("game:action", action => {
    const room = getRoom(socket);
    if (!room || !room.started || !room.players.has(socket.id)) return;
    if (!action || typeof action !== "object") return;
    if (!new Set(["throw", "pick", "move"]).has(action.type)) return;
    if (JSON.stringify(action).length > 1000) return;
    socket.to(room.hostId).emit("game:action", {
      fromSeat: socket.data.seat,
      action
    });
  });

  socket.on("room:leave", () => leaveRoom(socket));

  socket.on("disconnect", () => {
    leaveRoom(socket);
  });
});

function getRoom(socket) {
  const code = socket.data.roomCode;
  return code ? rooms.get(code) : null;
}
function cleanName(name) {
  const value = String(name || "플레이어").replace(/[<>]/g, "").trim();
  return value.slice(0, 12) || "플레이어";
}
function leaveRoom(socket) {
  const room = getRoom(socket);
  if (!room) return;
  room.players.delete(socket.id);
  socket.leave(room.code);
  socket.data.roomCode = null;
  socket.data.seat = null;

  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }
  // If the host leaves, close the room rather than silently changing authority.
  if (room.hostId === socket.id) {
    io.to(room.code).emit("room:closed", { message: "방장이 나가 방이 종료되었습니다." });
    rooms.delete(room.code);
    return;
  }
  if (room.started) {
    room.started = false;
    room.state = null;
    io.to(room.code).emit("game:ended", { message: "상대가 방을 나갔습니다. 다시 초대해 주세요." });
  }
  sendRoom(room);
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Augmented Yutnori server listening on ${PORT}`);
});
