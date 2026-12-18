const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT || 3000);
const WORLD_SIZE = 2400;
const MAX_PLAYERS = 4;
const MAX_WORLD_ENTITIES = 500;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const PROFILE_FILE = path.join(DATA_DIR, "profiles.json");
const ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const app = express();
const server = http.createServer(app);

const allowedOrigin = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map(s => s.trim()).filter(Boolean)
  : true;

const io = new Server(server, {
  cors: { origin: allowedOrigin, methods: ["GET", "POST"] },
  transports: ["websocket", "polling"],
  pingInterval: 25000,
  pingTimeout: 20000,
  maxHttpBufferSize: 1e5
});

app.disable("x-powered-by");
app.use(express.static(path.join(__dirname, "public"), {
  etag: true,
  maxAge: process.env.NODE_ENV === "production" ? "1h" : 0
}));
app.get("/health", (_req, res) => res.json({
  ok: true,
  service: "cham-tran-vo-tan-coop",
  rooms: rooms.size,
  players: io.engine.clientsCount
}));

// Rooms are intentionally ephemeral; player progression is persisted to DATA_DIR.
const rooms = new Map();
const chatThrottle = new Map();
const combatThrottle = new Map();
let profiles = {};
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(PROFILE_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(PROFILE_FILE, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) profiles = parsed;
  }
} catch (error) {
  console.error("Could not load profile store:", error.message);
}
let profileWriteTimer = null;
function persistProfiles() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const temp = `${PROFILE_FILE}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(profiles));
    fs.renameSync(temp, PROFILE_FILE);
  } catch (error) {
    console.error("Could not persist profiles:", error.message);
  }
}
function scheduleProfilePersist() {
  if (profileWriteTimer) return;
  profileWriteTimer = setTimeout(() => { profileWriteTimer = null; persistProfiles(); }, 500);
}
function validProfileKey(value) {
  return /^[a-zA-Z0-9_-]{16,80}$/.test(String(value || ""));
}

function cleanText(value, max = 240) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
}
function cleanName(value) {
  return cleanText(value, 20).replace(/[<>]/g, "") || "Survivor";
}
function cleanClan(value) {
  return cleanText(value, 20).replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase();
}
function validCode(value) {
  return /^[A-HJ-NP-Z2-9]{6}$/.test(String(value || "").toUpperCase());
}
function makeCode() {
  let code;
  do {
    code = Array.from({ length: 6 }, () =>
      ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)]
    ).join("");
  } while (rooms.has(code));
  return code;
}
function roomForSocket(socket) {
  const code = socket.data.roomCode;
  return code ? rooms.get(code) : null;
}
function publicPlayer(player, hostId) {
  return {
    id: player.id,
    name: player.name,
    clanTag: player.clanTag,
    isHost: player.id === hostId,
    x: player.x,
    y: player.y,
    angle: player.angle,
    hp: player.hp,
    maxHp: player.maxHp,
    classKey: player.classKey,
    weapon: player.weapon
  };
}
function sendRoomState(socket, room) {
  socket.emit("room:state", {
    roomCode: room.code,
    isHost: room.hostId === socket.id,
    hostId: room.hostId,
    selfId: socket.id,
    players: [...room.players.values()].map(p => publicPlayer(p, room.hostId)),
    match: { active: room.match.active, map: room.match.map, mode: room.match.mode, startedAt: room.match.startedAt, snapshotSeq: room.match.snapshotSeq },
    worldSnapshot: room.match.worldSnapshot || null
  });
}
function leaveRoom(socket) {
  const room = roomForSocket(socket);
  if (!room) return;
  const leaving = room.players.get(socket.id);
  room.players.delete(socket.id);
  socket.leave(room.code);
  if (leaving?.clanTag) socket.leave(`clan:${leaving.clanTag}`);
  socket.data.roomCode = null;
  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === socket.id) {
    room.hostId = room.players.keys().next().value;
    const newHost = room.players.get(room.hostId);
    io.to(room.code).emit("server:notice", {
      text: `${newHost?.name || "Người chơi mới"} trở thành chủ phòng.`
    });
  }
  io.to(room.code).emit("room:player-left", {
    id: socket.id,
    name: leaving?.name || "Người chơi",
    hostId: room.hostId
  });
  // Refresh host markers and roster after a host handoff.
  for (const id of room.players.keys()) {
    const member = io.sockets.sockets.get(id);
    if (member) sendRoomState(member, room);
  }
}

function joinRoom(socket, room, name, clanTag) {
  if (socket.data.roomCode) leaveRoom(socket);
  if (room.players.size >= MAX_PLAYERS) return { ok: false, error: "Phòng đã đủ 4 người." };
  const player = {
    id: socket.id,
    profileKey: validProfileKey(socket.data.profileKey) ? socket.data.profileKey : null,
    name: cleanName(name),
    clanTag: cleanClan(clanTag),
    x: WORLD_SIZE / 2,
    y: WORLD_SIZE / 2,
    angle: 0,
    hp: 100,
    maxHp: 100,
    classKey: "assault",
    weapon: "rifle",
    lastFireAt: 0,
    joinedAt: Date.now()
  };
  room.players.set(socket.id, player);
  socket.data.roomCode = room.code;
  socket.join(room.code);
  if (player.clanTag) socket.join(`clan:${player.clanTag}`);
  sendRoomState(socket, room);
  socket.to(room.code).emit("room:player-joined", publicPlayer(player, room.hostId));
  return { ok: true, roomCode: room.code };
}

function rateAllowed(socket, key, intervalMs, burst, windowMs) {
  const now = Date.now();
  const id = `${socket.id}:${key}`;
  const prev = chatThrottle.get(id) || [];
  const recent = prev.filter(t => now - t < windowMs);
  if (recent.length >= burst || (recent.length && now - recent[recent.length - 1] < intervalMs)) {
    chatThrottle.set(id, recent);
    return false;
  }
  recent.push(now);
  chatThrottle.set(id, recent);
  return true;
}

io.on("connection", socket => {
  socket.data.roomCode = null;

  socket.on("room:create", (data = {}, ack = () => {}) => {
    const code = makeCode();
    socket.data.profileKey = validProfileKey(data.profileKey) ? data.profileKey : null;
    const room = { code, hostId: socket.id, players: new Map(), createdAt: Date.now(), match: { active: false, map: "flooded", mode: "standard", startedAt: 0, snapshotSeq: 0, worldSnapshot: null } };
    rooms.set(code, room);
    const result = joinRoom(socket, room, data.name, data.clanTag);
    ack(result);
  });

  socket.on("room:join", (data = {}, ack = () => {}) => {
    const code = String(data.roomCode || "").toUpperCase();
    if (!validCode(code)) return ack({ ok: false, error: "Mã phòng phải gồm 6 ký tự hợp lệ." });
    const room = rooms.get(code);
    socket.data.profileKey = validProfileKey(data.profileKey) ? data.profileKey : null;
    if (!room) return ack({ ok: false, error: "Không tìm thấy phòng. Hãy kiểm tra mã phòng." });
    ack(joinRoom(socket, room, data.name, data.clanTag));
  });

  socket.on("room:leave", () => leaveRoom(socket));

  socket.on("profile:init", (key, ack = () => {}) => {
    if (!validProfileKey(key)) return ack({ ok: false, error: "Profile key không hợp lệ." });
    socket.data.profileKey = key;
    ack({ ok: true });
  });

  socket.on("profile:load", (ack = () => {}) => {
    const key = socket.data.profileKey;
    if (!validProfileKey(key)) return ack({ ok: false, error: "Profile key không hợp lệ." });
    ack({ ok: true, profile: profiles[key] || null });
  });

  socket.on("profile:save", (data = {}, ack = () => {}) => {
    const key = socket.data.profileKey;
    if (!validProfileKey(key) || !data || typeof data !== "object" || !rateAllowed(socket, "profile", 1000, 4, 10000)) return ack({ ok: false });
    const allowed = ["money", "wins", "bestKills", "bestEndlessWave", "bestEndlessScore", "accountXP", "accountLevel", "totalKills", "totalLoot", "totalRuns", "totalBosses", "bestCombo", "missionsCompleted"];
    const clean = {};
    for (const field of allowed) {
      const n = Number(data[field]);
      if (Number.isFinite(n)) clean[field] = Math.max(0, Math.min(1000000000, Math.floor(n)));
    }
    clean.upgrades = {};
    if (data.upgrades && typeof data.upgrades === "object") {
      for (const [keyName, value] of Object.entries(data.upgrades).slice(0, 40)) {
        if (/^[a-zA-Z0-9_-]{1,32}$/.test(keyName)) clean.upgrades[keyName] = Math.max(0, Math.min(100, Math.floor(Number(value) || 0)));
      }
    }
    clean.achievements = {};
    if (data.achievements && typeof data.achievements === "object") {
      for (const [keyName, value] of Object.entries(data.achievements).slice(0, 200)) {
        if (/^[a-zA-Z0-9_-]{1,48}$/.test(keyName)) clean.achievements[keyName] = !!value;
      }
    }
    clean.updatedAt = Date.now();
    profiles[key] = clean;
    scheduleProfilePersist();
    ack({ ok: true, updatedAt: clean.updatedAt });
  });

  socket.on("player:update", (data = {}) => {
    const room = roomForSocket(socket);
    if (!room) return;
    const player = room.players.get(socket.id);
    if (!player || !rateAllowed(socket, "player-update", 25, 60, 1000)) return;
    const x = Number(data.x), y = Number(data.y), angle = Number(data.angle);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(angle)) return;
    player.x = Math.max(0, Math.min(WORLD_SIZE, x));
    player.y = Math.max(0, Math.min(WORLD_SIZE, y));
    player.angle = Math.max(-Math.PI * 4, Math.min(Math.PI * 4, angle));
    player.hp = Math.max(0, Math.min(10000, Number(data.hp) || 0));
    player.maxHp = Math.max(1, Math.min(10000, Number(data.maxHp) || 100));
    player.classKey = cleanText(data.classKey, 24);
    player.weapon = cleanText(data.weapon, 24);
    player.name = cleanName(data.name || player.name);
    socket.to(room.code).volatile.emit("player:update", publicPlayer(player, room.hostId));
  });

  socket.on("match:start", (config = {}) => {
    const room = roomForSocket(socket);
    if (!room || room.hostId !== socket.id) return;
    const map = ["flooded", "arctic", "ruins"].includes(config.map) ? config.map : "flooded";
    const mode = ["standard", "endless"].includes(config.mode) ? config.mode : "standard";
    room.match = { active: true, map, mode, startedAt: Date.now(), snapshotSeq: 0 };
    io.to(room.code).emit("match:start", { map, mode, startedAt: room.match.startedAt });
  });

  // Clients never publish a world snapshot. Only the elected host can do so.
  socket.on("world:snapshot", (data = {}) => {
    const room = roomForSocket(socket);
    if (!room || room.hostId !== socket.id || !room.match.active || !rateAllowed(socket, "world-snapshot", 70, 20, 1000)) return;
    const number = (v, fallback = 0, min = -100000, max = 100000) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };
    const safeEntities = (value, kind) => {
      if (!Array.isArray(value)) return [];
      return value.slice(0, MAX_WORLD_ENTITIES).filter(v => v && typeof v === "object").map(v => {
        if (kind === "enemies") return {
          id: cleanText(v.id, 64), x: number(v.x), y: number(v.y), r: number(v.r, 12, 1, 100),
          hp: number(v.hp, 1, 0, 100000), maxHp: number(v.maxHp, 1, 1, 100000),
          speed: number(v.speed, 0, 0, 2000), type: cleanText(v.type, 20),
          shootTimer: number(v.shootTimer, 0, -10, 100), supportTimer: number(v.supportTimer, 0, -10, 100),
          stunTimer: number(v.stunTimer, 0, 0, 30), hitFlash: number(v.hitFlash, 0, 0, 5)
        };
        if (kind === "bullets") return {
          id: cleanText(v.id, 64), x: number(v.x), y: number(v.y), vx: number(v.vx), vy: number(v.vy),
          r: number(v.r, 4, 1, 30), fromPlayer: !!v.fromPlayer,
          dmg: number(v.dmg, 1, 0, 5000), color: /^#[0-9a-f]{3,8}$/i.test(String(v.color || "")) ? v.color : "#e2e8f0",
          life: number(v.life, 0, 0, 10), fromTurret: !!v.fromTurret
        };
        if (kind === "turrets") return { id: cleanText(v.id, 64), x: number(v.x), y: number(v.y), r: number(v.r, 13, 1, 60), hp: number(v.hp, 100, 0, 10000), life: number(v.life, 0, 0, 120), fireTimer: number(v.fireTimer, 0, -10, 30), angle: number(v.angle), damageMult: number(v.damageMult, 1, 0.5, 3) };
        return { id: cleanText(v.id, 64), x: number(v.x), y: number(v.y), type: cleanText(v.type, 20), amount: number(v.amount, 1, 0, 10000), r: number(v.r, 12, 1, 50), bob: number(v.bob, 0, -1000, 1000) };
      });
    };
    const safePoints = (value, kind) => {
      if (!Array.isArray(value)) return [];
      return value.slice(0, 200).filter(v => v && typeof v === "object").map(v => {
        if (kind === "rects") return { x: number(v.x), y: number(v.y), w: number(v.w, 0, 0, WORLD_SIZE), h: number(v.h, 0, 0, WORLD_SIZE), barricadeHp: number(v.barricadeHp, 0, 0, 100000) };
        if (kind === "houses") return { x: number(v.x), y: number(v.y), r: number(v.r, 50, 1, 500), barricadeHp: number(v.barricadeHp, 0, 0, 100000), maxBarricade: number(v.maxBarricade, 100, 1, 100000) };
        if (kind === "portals") return { x: number(v.x), y: number(v.y), r: number(v.r, 30, 1, 200), pair: number(v.pair, 0, 0, 20), color: cleanText(v.color, 20) };
        if (kind === "ice") return { x: number(v.x), y: number(v.y), r: number(v.r, 40, 1, 300), hp: number(v.hp, 0, 0, 10000), broken: !!v.broken };
        return { x: number(v.x), y: number(v.y), r: number(v.r, 20, 1, 200), phase: number(v.phase, 0, -1000, 1000) };
      });
    };
    const safeObject = (v, kind) => {
      if (!v || typeof v !== "object") return null;
      if (kind === "vault") return { x: number(v.x), y: number(v.y), r: number(v.r, 30, 1, 200), opened: !!v.opened, progress: number(v.progress, 0, 0, 10) };
      return { x: number(v.x), y: number(v.y), r: number(v.r, 40, 1, 300), active: !!v.active, progress: number(v.progress, 0, 0, 120), holdTime: number(v.holdTime, 10, 1, 300) };
    };
    const snapshot = {
      seq: ++room.match.snapshotSeq,
      at: Date.now(),
      enemies: safeEntities(data.enemies, "enemies"),
      bullets: safeEntities(data.bullets, "bullets"),
      lootItems: safeEntities(data.lootItems, "lootItems"),
      turrets: safeEntities(data.turrets, "turrets"),
      obstacles: safePoints(data.obstacles, "rects"),
      safeHouses: safePoints(data.safeHouses, "houses"),
      portals: safePoints(data.portals, "portals"),
      icePatches: safePoints(data.icePatches, "ice"),
      traps: safePoints(data.traps, "traps"),
      vault: safeObject(data.vault, "vault"),
      beacon: safeObject(data.beacon, "beacon"),
      tideLevel: number(data.tideLevel, 0, 0, 1),
      zoneTargetRadius: number(data.zoneTargetRadius, WORLD_SIZE / 2, 0, WORLD_SIZE),
      battleEvent: ["overdrive", "supply_bonus", "double_xp"].includes(data.battleEvent) ? data.battleEvent : null,
      battleEventLeft: number(data.battleEventLeft, 0, 0, 60),
      supplyDropTimer: number(data.supplyDropTimer, 0, 0, 3600),
      battleEventTimer: number(data.battleEventTimer, 0, 0, 3600),
      wave: Math.max(1, Math.min(999, Number(data.wave) || 1)),
      matchTime: Math.max(0, Math.min(86400, Number(data.matchTime) || 0)),
      zoneRadius: Math.max(0, Math.min(WORLD_SIZE, Number(data.zoneRadius) || WORLD_SIZE)),
      zoneTimer: Math.max(0, Math.min(3600, Number(data.zoneTimer) || 0)),
      zonePhase: Math.max(0, Math.min(2, Number(data.zonePhase) || 0))
    };
    // Reject oversized/malformed payloads before broadcasting.
    if (JSON.stringify(snapshot).length > 90000) return;
    room.match.worldSnapshot = snapshot;
    socket.to(room.code).volatile.emit("world:snapshot", snapshot);
  });

  socket.on("loot:claim-request", (data = {}) => {
    const room = roomForSocket(socket);
    const player = room?.players.get(socket.id);
    const lootId = cleanText(data.lootId, 64);
    if (!room || !player || !room.match.active || !lootId || !rateAllowed(socket, "loot", 250, 8, 5000)) return;
    if (room.hostId !== socket.id) io.to(room.hostId).emit("loot:claim-check", { playerId: socket.id, lootId });
  });

  socket.on("loot:claim-commit", (data = {}) => {
    const room = roomForSocket(socket);
    if (!room || room.hostId !== socket.id || !room.match.active) return;
    const playerId = cleanText(data.playerId, 64);
    const player = room.players.get(playerId);
    const item = data.item && typeof data.item === "object" ? data.item : null;
    if (!player || !item || !cleanText(item.id, 64)) return;
    const safeItem = {
      id: cleanText(item.id, 64), x: Math.max(0, Math.min(WORLD_SIZE, Number(item.x) || 0)),
      y: Math.max(0, Math.min(WORLD_SIZE, Number(item.y) || 0)),
      type: cleanText(item.type, 20), amount: Math.max(0, Math.min(10000, Number(item.amount) || 0)),
      r: Math.max(1, Math.min(50, Number(item.r) || 12)), bob: 0
    };
    if (!["ammo", "medkit", "armor", "scrap", "money", "battery", "intel"].includes(safeItem.type)) return;
    io.to(room.code).emit("loot:claimed", { playerId, item: safeItem });
  });

  socket.on("player:damage", (data = {}) => {
    const room = roomForSocket(socket);
    if (!room || room.hostId !== socket.id || !room.match.active) return;
    const target = room.players.get(cleanText(data.targetId, 64));
    const amount = Number(data.amount);
    if (!target || !Number.isFinite(amount) || amount <= 0 || amount > 150 || !rateAllowed(socket, "player-damage", 15, 100, 1000)) return;
    target.hp = Math.max(0, target.hp - amount);
    io.to(room.code).emit("player:update", publicPlayer(target, room.hostId));
  });

  socket.on("combat:emp", (data = {}) => {
    const room = roomForSocket(socket);
    const shooter = room?.players.get(socket.id);
    const x = Number(data.x), y = Number(data.y);
    if (!room || !shooter || !room.match.active || ![x, y].every(Number.isFinite) || Math.hypot(x - shooter.x, y - shooter.y) > 100 || !rateAllowed(socket, "emp", 7000, 1, 7000)) return;
    if (room.hostId !== socket.id) io.to(room.hostId).emit("combat:remote-emp", { playerId: socket.id, x, y });
  });

  socket.on("combat:turret", (data = {}) => {
    const room = roomForSocket(socket);
    const shooter = room?.players.get(socket.id);
    const x = Number(data.x), y = Number(data.y);
    if (!room || !shooter || !room.match.active || ![x, y].every(Number.isFinite) || Math.hypot(x - shooter.x, y - shooter.y) > 100 || !rateAllowed(socket, "turret", 12000, 1, 12000)) return;
    if (room.hostId !== socket.id) io.to(room.hostId).emit("combat:remote-turret", { playerId: socket.id, x, y, classKey: shooter.classKey });
  });

  // Remote fire requests are validated and forwarded to the host for simulation.
  socket.on("combat:fire", (data = {}) => {
    const room = roomForSocket(socket);
    const shooter = room?.players.get(socket.id);
    if (!room || !shooter || !room.match.active || !rateAllowed(socket, "fire", 65, 18, 1000)) return;
    const x = Number(data.x), y = Number(data.y), angle = Number(data.angle);
    const weapon = ["rifle", "shotgun", "sniper"].includes(data.weapon) ? data.weapon : "rifle";
    const cooldown = weapon === "shotgun" ? 450 : weapon === "sniper" ? 560 : 110;
    if (![x, y, angle].every(Number.isFinite) || x < 0 || y < 0 || x > WORLD_SIZE || y > WORLD_SIZE) return;
    // Fire must originate near the last server-observed player position.
    if (Math.hypot(x - shooter.x, y - shooter.y) > 180 || Date.now() - shooter.lastFireAt < cooldown) return;
    shooter.lastFireAt = Date.now();
    io.to(room.hostId).emit("combat:remote-fire", {
      playerId: socket.id, x, y, angle,
      weapon,
      classKey: cleanText(shooter.classKey, 24),
      at: Date.now()
    });
  });

  socket.on("match:end", (result = {}) => {
    const room = roomForSocket(socket);
    if (!room || room.hostId !== socket.id) return;
    room.match.active = false;
    io.to(room.code).emit("match:end", {
      extracted: !!result.extracted,
      victory: !!result.victory
    });
  });

  socket.on("chat:send", (data = {}) => {
    const channel = ["world", "party", "clan", "dm"].includes(data.channel) ? data.channel : "party";
    const text = cleanText(data.text, 240);
    if (!text || !rateAllowed(socket, "chat", 650, 8, 10000)) return;
    const room = roomForSocket(socket);
    const sender = room?.players.get(socket.id);
    if (!room || !sender) return;
    const message = {
      id: `${socket.id}:${Date.now()}`,
      channel,
      text,
      name: sender.name,
      fromId: socket.id,
      at: Date.now()
    };
    if (channel === "world") {
      io.emit("chat:message", message);
    } else if (channel === "party") {
      io.to(room.code).emit("chat:message", message);
    } else if (channel === "clan") {
      if (!sender.clanTag) {
        socket.emit("server:notice", { text: "Bạn cần đặt Tên Clan khi vào phòng để dùng Clan Chat." });
        return;
      }
      io.to(`clan:${sender.clanTag}`).emit("chat:message", message);
    } else {
      const targetId = cleanText(data.toId, 64);
      if (!room.players.has(targetId) || targetId === socket.id) {
        socket.emit("server:notice", { text: "Người nhận tin nhắn riêng không hợp lệ." });
        return;
      }
      io.to(socket.id).emit("chat:message", message);
      io.to(targetId).emit("chat:message", message);
    }
  });

  socket.on("party:ping", (data = {}) => {
    const room = roomForSocket(socket);
    const sender = room?.players.get(socket.id);
    if (!room || !sender || !rateAllowed(socket, "ping", 1200, 5, 10000)) return;
    const x = Number(data.x), y = Number(data.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    io.to(room.code).emit("party:ping", {
      name: sender.name,
      x: Math.max(0, Math.min(WORLD_SIZE, x)),
      y: Math.max(0, Math.min(WORLD_SIZE, y)),
      at: Date.now()
    });
  });

  socket.on("disconnect", () => {
    leaveRoom(socket);
    for (const key of chatThrottle.keys()) if (key.startsWith(`${socket.id}:`)) chatThrottle.delete(key);
    for (const key of combatThrottle.keys()) if (key.startsWith(`${socket.id}:`)) combatThrottle.delete(key);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Co-op server listening on 0.0.0.0:${PORT}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (profileWriteTimer) { clearTimeout(profileWriteTimer); profileWriteTimer = null; }
    persistProfiles();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
