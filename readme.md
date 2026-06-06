# WebSocket — Complete Notes

---

## 1. What are WebSockets?

WebSocket is a protocol that enables **persistent, full-duplex (bidirectional)** communication between a client and server over a **single TCP connection**. Unlike HTTP which is request-response (client always initiates), WebSocket allows both sides to send data at any time.

- Built on top of TCP/IP
- Uses an HTTP **upgrade handshake** to establish the connection (HTTP 101 Switching Protocols)
- Once connected, communication uses lightweight **WebSocket frames** — no HTTP header overhead per message
- URL scheme: `ws://` (unsecured) or `wss://` (TLS/SSL secured, use in production)

---

## 2. WebSocket vs HTTP

| Feature | HTTP | WebSocket |
|---|---|---|
| Connection | New per request | Persistent (single TCP connection) |
| Direction | Client → Server only | Both directions |
| Overhead | Headers on every request | Only on initial handshake |
| Latency | Higher (new connection) | Lower (connection already open) |
| Use case | Fetch pages, REST APIs | Chat, live feeds, games, notifications |
| Statefulness | Stateless | **Stateful** |

> The stateful nature is the most important difference. It's what makes WebSockets powerful — and also what makes them harder to scale.

---

## 3. Connection Lifecycle

### 3.1 The Handshake

The client initiates a regular HTTP request with special upgrade headers:

```
GET /chat HTTP/1.1
Host: localhost:8080
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==
Sec-WebSocket-Version: 13
```

The server responds with:

```
HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=
```

After this, the TCP connection is "upgraded" — it's no longer HTTP. Both sides can now send WebSocket frames freely.

### 3.2 Connection States (Client Side)

```
new WebSocket(url)
       │
       ▼
  ┌─────────────┐
  │ CONNECTING  │  readyState = 0
  │  (waiting   │
  │ for server) │
  └──────┬──────┘
         │ server accepts
         ▼
  ┌─────────────┐
  │    OPEN     │  readyState = 1  ← messages can flow here
  └──────┬──────┘
         │ close() called or server closes
         ▼
  ┌─────────────┐
  │   CLOSING   │  readyState = 2
  └──────┬──────┘
         │
         ▼
  ┌─────────────┐
  │   CLOSED    │  readyState = 3
  └─────────────┘
```

---

## 4. Client-Side Code (Browser)

```javascript
// 1. Create connection — uses current page's port dynamically
const { port } = window.location;
const wsConnection = new WebSocket(`ws://localhost:${port}`);

// 2. Connection opened — safe to start sending
wsConnection.onopen = function () {
  console.log("Connected!");

  // Attach listeners AFTER open — not before
  messageSendButton.addEventListener("click", function () {
    const message = messageInput.value;
    if (message) {
      // Always JSON.stringify for structured data
      wsConnection.send(JSON.stringify({ message: message }));
      messageInput.value = "";
    }
  });
};

// 3. Message received from server
wsConnection.onmessage = function (event) {
  const messageData = JSON.parse(event.data);  // parse JSON back
  const li = document.createElement("li");
  li.textContent = messageData.message;
  messagesContainer.appendChild(li);
};

// 4. Error occurred
wsConnection.onerror = function (error) {
  console.error("WebSocket error:", error);
  // NOTE: errors don't automatically close the connection
};

// 5. Connection closed
wsConnection.onclose = function () {
  console.log("Disconnected from WebSocket server");
  // Good place to trigger reconnect logic
};
```

> **Why attach listener inside `onopen`?**
> If user clicks send before the connection is ready, `wsConnection.send()` will throw. Wrapping it in `onopen` ensures the socket is in OPEN state before any sends happen.

---

## 5. Server-Side Code (Node.js)

```javascript
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'path'
import { WebSocketServer } from 'ws'
import { redisPublish, redisSubscribe } from './connection.js'

const PORT = process.env.PORT || 8080;
const REDIS_CHANNEL = "websocket_messages";

// Step 1: Create a regular HTTP server first
const httpServer = http.createServer(async function (req, res) {
  const indexfile = await fs.readFile(path.resolve('./index.html'), 'utf-8');
  res.writeHead(200, { 'Content-Type': 'text/html' });
  return res.end(indexfile);
});

// Step 2: Attach WebSocket server on top of HTTP server
const wsServer = new WebSocketServer({ server: httpServer });

// Step 3: Subscribe to Redis channel (to receive messages from other servers)
redisSubscribe.subscribe(REDIS_CHANNEL, function (message) {
  console.log("Subscribed to Redis channel:", message);
});

redisSubscribe.on("message", function (channel, message) {
  // Safety check: ignore messages from other channels
  if (channel !== REDIS_CHANNEL) return;

  // Broadcast to all clients connected to THIS server instance
  wsServer.clients.forEach(function (client) {
    if (client.readyState === 1) {  // 1 = OPEN
      client.send(message);
    }
  });
});

// Step 4: Handle new WebSocket connections
wsServer.on("connection", function (websocket) {
  console.log("New client connected!");

  websocket.on("message", async function (data) {
    console.log("Message received:", data.toString());

    // Instead of broadcasting directly, publish to Redis
    // Redis will fan it out to ALL server instances
    await redisPublish.publish(REDIS_CHANNEL, data.toString());
  });

  websocket.on("close", function () {
    console.log("Client disconnected");
  });
});

// Step 5: Start listening
httpServer.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
```

### 5.1 Key Server Concepts

**`res.writeHead()` vs `res.setHeader()`**

```javascript
// writeHead — sets status code + all headers in one shot
res.writeHead(200, { 'Content-Type': 'text/html' });

// setHeader — sets a single header, status code set separately
res.setHeader('Content-Type', 'text/html');
res.statusCode = 200;
// res.end() still needed in both cases
```

**Send vs Broadcast**

```javascript
// Send to ONE specific client (the one who sent the message)
websocket.send(data.toString());

// Broadcast to ALL connected clients on this server
wsServer.clients.forEach(function (client) {
  if (client.readyState === 1) {
    client.send(data.toString());
  }
});

// Broadcast to all EXCEPT sender
wsServer.clients.forEach(function (client) {
  if (client !== websocket && client.readyState === 1) {
    client.send(data.toString());
  }
});
```

---

## 6. Data Exchange

Always use JSON for structured data:

```javascript
// Sending
wsConnection.send(JSON.stringify({ message: "hello", userId: 42 }));

// Receiving on server — data comes as Buffer
websocket.on("message", function (data) {
  const parsed = JSON.parse(data.toString()); // Buffer → string → object
});

// Receiving on client — data comes as string
wsConnection.onmessage = function (event) {
  const parsed = JSON.parse(event.data); // string → object
};
```

Supported data types: `String`, `Blob`, `ArrayBuffer`, `TypedArray` (for binary like images/audio).

---

## 7. Scaling WebSockets

This is where things get interesting. WebSockets are **stateful** — the connection lives in memory on a specific server. This creates a challenge when you need more than one server.

### 7.1 The Problem

```
Without scaling:

  Client A ──────────────────────┐
  Client B ──────────────────────┤──► Server 1
  Client C ──────────────────────┘

  All clients are on the same server.
  Server can broadcast to all of them easily.
  BUT: server has a hard limit on connections (RAM, CPU).
```

### 7.2 Vertical Scaling (Scale Up)

Add more RAM/CPU to the **same** server.

```
Server: 4GB RAM → 8GB RAM → 16GB RAM ...
```

**Pros:**
- Simple — no code changes needed
- No cross-server communication problem

**Cons:**
- You **cannot** resize a running server without downtime
- Hard physical limit — you can't keep doubling RAM forever
- Expensive at high tiers
- Single point of failure still exists

### 7.3 Horizontal Scaling (Scale Out)

Add **more servers** behind a load balancer.

```
                    ┌──────────────────────────┐
                    │       Load Balancer       │
                    │   (Nginx / HAProxy / AWS  │
                    │         ALB)              │
                    └──────┬────────┬───────────┘
                           │        │
                   ┌───────▼──┐  ┌──▼───────┐
                   │ Server 1 │  │ Server 2 │
                   │          │  │          │
                   │ Client A │  │ Client B │
                   │ Client C │  │ Client D │
                   └──────────┘  └──────────┘
```

**The Problem:** Client A (on Server 1) sends a message. Server 1 broadcasts to Client A and Client C. But Client B and Client D on Server 2 **never receive it**.

> This is the core challenge of horizontal WebSocket scaling. Each server only knows about its own connected clients.

### 7.4 Sticky Sessions (Session Affinity)

Before solving the cross-server problem, you also need to handle **reconnections**. When a client reconnects, the load balancer might route it to a different server. That new server has no idea about the client's previous session.

**Sticky sessions** tell the load balancer: "once a client connects to Server X, always send that client back to Server X."

```nginx
# Nginx config for sticky sessions with WebSockets
upstream websocket_servers {
  ip_hash;  # routes same IP to same server
  server server1:8080;
  server server2:8080;
}

server {
  location / {
    proxy_pass http://websocket_servers;

    # These headers are REQUIRED for WebSocket upgrade to work through Nginx
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "Upgrade";
    proxy_set_header Host $host;
  }
}
```

> Without `proxy_set_header Upgrade` and `Connection "Upgrade"`, Nginx will not pass WebSocket connections through. It will only see it as a failed HTTP request.

### 7.5 Redis Pub/Sub as the Message Broker (Relay Server)

This is the industry-standard solution. Instead of servers talking to each other directly, they all talk to **Redis**. Redis acts as the relay/broker.

```
                    ┌──────────────────────────┐
                    │       Load Balancer       │
                    └──────┬────────┬───────────┘
                           │        │
                   ┌───────▼──┐  ┌──▼───────┐
                   │ Server 1 │  │ Server 2 │
                   │          │  │          │
                   │ Client A │  │ Client B │
                   │ Client C │  │ Client D │
                   └────┬─────┘  └────┬─────┘
                        │             │
                        │  publish /  │
                        │  subscribe  │
                        │             │
                   ┌────▼─────────────▼──────┐
                   │          Redis           │
                   │    channel: "messages"   │
                   └─────────────────────────┘
```

**Message flow:**

```
1. Client A (on Server 1) sends: { message: "hello everyone" }

2. Server 1 receives it
   └── publishes to Redis channel "messages"

3. Redis fans out to ALL subscribers:
   ├── Server 1 receives it (from Redis) → sends to Client A, Client C
   └── Server 2 receives it (from Redis) → sends to Client B, Client D

Result: All clients on all servers received the message ✓
```

**Redis connection setup:**

```javascript
// connection.js
import { createClient } from 'redis';

// Need TWO separate clients:
// - One for publishing (can do other operations too)
// - One for subscribing (a subscribed client can ONLY subscribe)
const redisPublish = createClient({ url: 'redis://localhost:6379' });
const redisSubscribe = createClient({ url: 'redis://localhost:6379' });

await redisPublish.connect();
await redisSubscribe.connect();

export { redisPublish, redisSubscribe };
```

> **Why two clients?** Once a Redis client enters subscribe mode, it can ONLY send subscribe/unsubscribe commands. It can't publish. So you need a separate client instance for publishing.

**Why Redis Pub/Sub is fire-and-forget:**

```
Server 2 goes down at 12:00 PM
  │
  ▼
Redis publishes a message at 12:01 PM
  │
  ▼
Server 2 is still down — it MISSES the message
  │
  ▼
Server 2 comes back up at 12:02 PM
  │
  ▼
That message is GONE — Redis did not store it
```

This is acceptable for real-time chat (missed messages during downtime). If you need guaranteed delivery, use **Kafka** instead (see Section 8.3).

### 7.6 Shared State in Redis

Cross-server messaging is solved. But there's still the problem of **shared state**. If Server 1 stores "which users are in which chat room" in memory, Server 2 has no idea.

Use Redis as a shared store:

```javascript
// When user joins a room
await redisPublish.hSet(`room:general`, userId, socketId);

// When user leaves a room
await redisPublish.hDel(`room:general`, userId);

// Get all users in a room (from any server)
const users = await redisPublish.hGetAll(`room:general`);
```

---

## 8. Production Concerns

### 8.1 Heartbeats (Ping/Pong)

WebSocket connections can go **silently dead** — the client disappears (phone dies, network drops) without sending a close frame. The server keeps the connection open, wasting memory.

WebSocket protocol has built-in ping/pong frames:

```javascript
// Server-side: send ping every 30 seconds
wsServer.on("connection", function (websocket) {
  websocket.isAlive = true;

  websocket.on("pong", function () {
    websocket.isAlive = true; // client responded, still alive
  });
});

// Check every 30 seconds
setInterval(function () {
  wsServer.clients.forEach(function (client) {
    if (client.isAlive === false) {
      return client.terminate(); // did not respond to last ping — kill it
    }
    client.isAlive = false;
    client.ping(); // send ping — expect pong back
  });
}, 30000);
```

### 8.2 Client-Side Reconnection Logic

Connections drop. A production client should automatically try to reconnect:

```javascript
function createWebSocket() {
  const ws = new WebSocket(`ws://localhost:${port}`);
  let reconnectDelay = 1000; // start with 1 second

  ws.onopen = function () {
    console.log("Connected");
    reconnectDelay = 1000; // reset delay on successful connect
  };

  ws.onclose = function () {
    console.log(`Disconnected. Reconnecting in ${reconnectDelay}ms...`);
    setTimeout(function () {
      reconnectDelay = Math.min(reconnectDelay * 2, 30000); // exponential backoff, max 30s
      createWebSocket();
    }, reconnectDelay);
  };

  ws.onerror = function (error) {
    console.error("Error:", error);
    ws.close(); // triggers onclose which handles reconnect
  };

  return ws;
}

const wsConnection = createWebSocket();
```

**Exponential backoff** means: wait 1s, then 2s, then 4s, then 8s... up to a max. This prevents all clients hammering the server simultaneously after a restart.

### 8.3 When Redis Pub/Sub is Not Enough — Kafka

| | Redis Pub/Sub | Kafka |
|---|---|---|
| Message persistence | ❌ Fire-and-forget | ✅ Stored on disk |
| Message replay | ❌ No | ✅ Yes (replay from any point) |
| Throughput | Good | Very high |
| Complexity | Simple | More complex to set up |
| Use case | Real-time chat | Financial events, audit logs, analytics |

Use Redis for most WebSocket apps. Switch to Kafka when:
- You cannot afford to lose messages
- You need to replay event history
- You're processing very high volumes (millions/sec)

### 8.4 WebSocket vs SSE vs Long Polling

```
                     Server → Client only?
                              │
                  ┌───────────┴────────────┐
                 YES                       NO
                  │                        │
                 SSE               WebSocket needed
          (simpler, HTTP/2
          handles multiplexing)
```

| | WebSocket | SSE (Server-Sent Events) | Long Polling |
|---|---|---|---|
| Direction | Bidirectional | Server → Client only | Bidirectional |
| Protocol | WS protocol | HTTP | HTTP |
| Complexity | Medium | Simple | Simple |
| Use case | Chat, games | Notifications, feeds | Fallback |
| Reconnect | Manual | Automatic (built-in) | Every request |

**SSE example (when you only need server → client):**

```javascript
// Server
res.setHeader('Content-Type', 'text/event-stream');
res.setHeader('Cache-Control', 'no-cache');

setInterval(() => {
  res.write(`data: ${JSON.stringify({ time: Date.now() })}\n\n`);
}, 1000);

// Client
const source = new EventSource('/stream');
source.onmessage = (event) => console.log(JSON.parse(event.data));
```

---

## 9. Full Architecture Diagram (Production)

```
  Client A        Client B        Client C        Client D
     │               │               │               │
     │    ws://       │    ws://       │    ws://       │    ws://
     └───────┐        └───────┐        └───────┐        └───────┐
             │                │                │                │
     ┌───────▼────────────────▼────────────────▼────────────────▼───┐
     │                    Load Balancer                              │
     │              (Nginx — sticky sessions,                        │
     │              forwards Upgrade headers)                        │
     └─────────────────────┬───────────────┬───────────────────────┘
                           │               │
              ┌────────────▼──┐     ┌──────▼────────────┐
              │   Server 1    │     │     Server 2       │
              │  (Node + ws)  │     │   (Node + ws)      │
              │               │     │                    │
              │ Client A ✓    │     │ Client C ✓         │
              │ Client B ✓    │     │ Client D ✓         │
              └──────┬────────┘     └────────┬───────────┘
                     │   publish/subscribe    │
                     └──────────┬────────────┘
                                │
              ┌─────────────────▼──────────────────────┐
              │              Redis                      │
              │  ┌─────────────────────────────────┐   │
              │  │  Pub/Sub: channel "messages"     │   │
              │  └─────────────────────────────────┘   │
              │  ┌─────────────────────────────────┐   │
              │  │  Shared state: rooms, users, etc │   │
              │  └─────────────────────────────────┘   │
              └────────────────────────────────────────┘
```

---

## 10. HTTP Status Codes Relevant to WebSocket

| Code | Meaning |
|---|---|
| 101 | Switching Protocols — WebSocket handshake successful |
| 200 | OK — normal HTTP response (serving index.html) |
| 426 | Upgrade Required — server requires WebSocket |

**WebSocket Close Codes:**

| Code | Meaning |
|---|---|
| 1000 | Normal closure |
| 1001 | Going away (browser tab closed) |
| 1006 | Abnormal closure (no close frame received — connection dropped) |
| 1011 | Server internal error |

---

## 11. Complete Message Flow (With Redis, Two Servers)

```
Step 1: Client A types "hello" and clicks Send
        wsConnection.send(JSON.stringify({ message: "hello" }))

Step 2: Server 1 receives it
        websocket.on("message", async (data) => {
          await redisPublish.publish("websocket_messages", data.toString())
        })

Step 3: Redis receives the publish
        and fans it out to ALL subscribers

Step 4: Server 1 receives from Redis (it subscribed to the channel)
        Sends to: Client A, Client B (its local clients)

Step 5: Server 2 also receives from Redis
        Sends to: Client C, Client D (its local clients)

Result: All 4 clients see "hello" in real-time ✓
```

---

## 12. Common Gotchas

**1. Forgetting readyState check**
```javascript
// ❌ Wrong — client might be closing/closed
client.send(message);

// ✅ Correct
if (client.readyState === 1) {
  client.send(message);
}
```

**2. Using `\n` instead of separate Paragraphs in send**
Data sent via WebSocket doesn't care about newlines — just send JSON properly structured.

**3. Not parsing JSON on receive**
```javascript
// ❌ Wrong — event.data is a string
messagesContainer.textContent = event.data;

// ✅ Correct — parse first
const data = JSON.parse(event.data);
messagesContainer.textContent = data.message;
```

**4. One Redis client for both pub and sub**
```javascript
// ❌ Wrong — subscribed client cannot publish
const redis = createClient();
await redis.subscribe("channel", handler);
await redis.publish("channel", msg); // throws error

// ✅ Correct — two separate clients
const redisSub = createClient(); // only subscribes
const redisPub = createClient(); // publishes and other ops
```

**5. Load balancer not passing Upgrade headers**
```javascript
// Nginx MUST have these or WebSocket handshake fails silently
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "Upgrade";
```

---

## 13. Quick Reference

```
WebSocket readyState values:
  0 = CONNECTING
  1 = OPEN        ← only send when this
  2 = CLOSING
  3 = CLOSED

WebSocket URL schemes:
  ws://   → development (no TLS)
  wss://  → production  (with TLS)

Redis Pub/Sub rule:
  subscribed client  → can ONLY subscribe/unsubscribe
  publishing client  → can publish + other commands
  → always create TWO redis clients

Scaling summary:
  Vertical   → more RAM/CPU on same server (downtime, has limits)
  Horizontal → more servers (needs sticky sessions + Redis broker)
```