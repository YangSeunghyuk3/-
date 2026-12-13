// Socket.IO bridge for the online two-player Yutnori game.
(() => {
  const socket = io({ transports: ["websocket", "polling"] });
  let roomCode = null;
  let seat = null;
  let isHost = false;
  let room = null;

  const emitAck = (event, payload) => new Promise((resolve, reject) => {
    socket.timeout(10000).emit(event, payload, (err, result) => {
      if (err) return reject(new Error("서버 응답 시간이 초과됐습니다."));
      resolve(result || { ok: false, error: "서버 응답이 올바르지 않습니다." });
    });
  });

  window.YutOnline = {
    socket,
    get roomCode() { return roomCode; },
    get seat() { return seat; },
    get isHost() { return isHost; },
    get room() { return room; },
    connected: () => socket.connected,
    create: async name => {
      const r = await emitAck("room:create", { name });
      if (r.ok) { roomCode = r.code; seat = r.seat; isHost = true; room = r.room || null; }
      return r;
    },
    join: async (code, name) => {
      const r = await emitAck("room:join", { code, name });
      if (r.ok) { roomCode = r.code; seat = r.seat; isHost = false; room = r.room || null; }
      return r;
    },
    start: () => emitAck("game:start"),
    publishState: state => {
      if (isHost && socket.connected) socket.emit("game:state", state);
    },
    sendAction: action => {
      if (!isHost && roomCode && socket.connected) socket.emit("game:action", action);
    },
    leave: () => {
      if (roomCode) socket.emit("room:leave");
      roomCode = null; seat = null; isHost = false; room = null;
    },
    on: (event, callback) => socket.on(event, callback)
  };

  socket.on("room:update", data => { room = data; });
  socket.on("room:closed", () => { roomCode = null; seat = null; isHost = false; room = null; });
  socket.on("disconnect", () => {
    roomCode = null; seat = null; isHost = false; room = null;
  });
  socket.on("connect", () => console.info("온라인 서버 연결됨"));
})();
