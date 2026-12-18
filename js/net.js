// Peer-to-peer networking for online games, on top of PeerJS (WebRTC).
//
// One player hosts. Their browser keeps the real game state and runs the
// rules; everyone else connects straight to the host with a room code. The
// public PeerJS broker is only used to introduce the browsers to each other.

const PREFIX = 'hexhaven-v1-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newRoomCode() {
  let s = '';
  for (let i = 0; i < 5; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return s;
}

export function normaliseCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

// Identifies this player to the host so a reload returns them to their seat.
// It is kept per browser tab (sessionStorage survives a reload), so two
// players sharing one browser in separate tabs are never mistaken for each
// other. A player who closes the tab gets back in by joining with the same name.
export function clientId() {
  const KEY = 'hexhaven.client';
  const make = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    let id = sessionStorage.getItem(KEY);
    if (!id) {
      id = make();
      sessionStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    if (!clientId.memo) clientId.memo = make();
    return clientId.memo;
  }
}

// For local development: ?broker=localhost:9000 points at a self-run PeerJS
// server. Only loopback addresses are accepted, so an invite link can never
// route players through someone else's server.
function brokerOverride() {
  try {
    const b = new URLSearchParams(window.location.search).get('broker');
    if (!b) return null;
    const [host, port] = b.split(':');
    if (!['localhost', '127.0.0.1'].includes(host)) return null;
    return { host, port: Number(port) || 9000, path: '/', secure: false };
  } catch {
    return null;
  }
}

export function brokerParam() {
  const o = brokerOverride();
  return o ? `${o.host}:${o.port}` : null;
}

function peerOptions() {
  return { debug: 0, ...(brokerOverride() || {}) };
}

function peerAvailable() {
  return typeof window !== 'undefined' && typeof window.Peer === 'function';
}

const ERROR_TEXT = {
  'peer-unavailable': 'No game with that code is open. Check the code and that the host is still in the lobby.',
  'unavailable-id': 'That room code is already in use.',
  network: 'Could not reach the connection service. Check your internet connection.',
  'server-error': 'The connection service is not responding. Try again in a moment.',
  'socket-error': 'Lost contact with the connection service.',
  'socket-closed': 'Lost contact with the connection service.',
  'browser-incompatible': 'This browser does not support online play.',
  webrtc: 'The browsers could not connect directly. A strict firewall or VPN may be blocking it.',
};

export function describeError(err) {
  return ERROR_TEXT[err && err.type] || (err && err.message) || 'Connection problem.';
}

/**
 * Host side. `handlers`: onReady(code), onMessage(connId, msg), onJoin(connId),
 * onLeave(connId), onError(err).
 */
export class HostRoom {
  constructor(code, handlers) {
    this.code = code;
    this.handlers = handlers;
    this.conns = new Map();
    this.closed = false;
    this.retries = 0;
    this.open();
  }

  open() {
    if (!peerAvailable()) {
      this.handlers.onError({ type: 'browser-incompatible' });
      return;
    }
    this.peer = new window.Peer(PREFIX + this.code, peerOptions());
    this.peer.on('open', () => { this.retries = 0; this.handlers.onReady(this.code); });
    this.peer.on('connection', (conn) => this.accept(conn));
    this.peer.on('disconnected', () => {
      if (this.closed) return;
      // Keep existing player connections; just re-register with the broker.
      setTimeout(() => { if (!this.closed && this.peer && !this.peer.destroyed) this.peer.reconnect(); }, 1500);
    });
    this.peer.on('error', (err) => {
      // After a reload the old registration can linger for a few seconds.
      if (err.type === 'unavailable-id' && this.retries < 6) {
        this.retries++;
        this.peer.destroy();
        setTimeout(() => { if (!this.closed) this.open(); }, 2500);
        return;
      }
      if (err.type === 'peer-unavailable') return;
      this.handlers.onError(err);
    });
  }

  accept(conn) {
    const id = conn.connectionId;
    conn.on('open', () => {
      this.conns.set(id, conn);
      this.handlers.onJoin(id);
    });
    conn.on('data', (msg) => {
      if (msg && typeof msg === 'object') this.handlers.onMessage(id, msg);
    });
    const gone = () => {
      if (!this.conns.has(id)) return;
      this.conns.delete(id);
      this.handlers.onLeave(id);
    };
    conn.on('close', gone);
    conn.on('error', gone);
  }

  send(connId, msg) {
    const conn = this.conns.get(connId);
    if (conn && conn.open) conn.send(msg);
  }

  drop(connId) {
    const conn = this.conns.get(connId);
    if (conn) {
      this.conns.delete(connId);
      setTimeout(() => conn.close(), 200);
    }
  }

  close() {
    this.closed = true;
    for (const c of this.conns.values()) c.close();
    this.conns.clear();
    if (this.peer) this.peer.destroy();
  }
}

/**
 * Player side. `handlers`: onOpen(), onMessage(msg), onClose(), onError(err).
 */
export class ClientLink {
  constructor(code, handlers) {
    this.code = code;
    this.handlers = handlers;
    this.closed = false;
    if (!peerAvailable()) {
      setTimeout(() => handlers.onError({ type: 'browser-incompatible' }));
      return;
    }
    this.peer = new window.Peer(peerOptions());
    this.peer.on('open', () => this.connect());
    this.peer.on('error', (err) => {
      if (this.closed) return;
      this.handlers.onError(err);
    });
  }

  connect() {
    if (this.closed) return;
    // Binary serialization splits large messages (a full game state) into chunks.
    const conn = this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'binary' });
    this.conn = conn;
    let opened = false;
    const timer = setTimeout(() => {
      if (!opened && !this.closed) this.handlers.onError({ type: 'webrtc' });
    }, 15000);
    conn.on('open', () => {
      opened = true;
      clearTimeout(timer);
      this.handlers.onOpen();
    });
    conn.on('data', (msg) => {
      if (msg && typeof msg === 'object') this.handlers.onMessage(msg);
    });
    conn.on('close', () => {
      clearTimeout(timer);
      if (!this.closed && opened) this.handlers.onClose();
    });
    conn.on('error', () => {});
  }

  send(msg) {
    if (this.conn && this.conn.open) this.conn.send(msg);
  }

  close() {
    this.closed = true;
    if (this.conn) this.conn.close();
    if (this.peer) this.peer.destroy();
  }
}
