import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'path'
import {WebSocketServer} from 'ws'
import {redisPublish, redisSubscribe} from './connection.js'

const PORT = process.env.PORT || 8080;
const REDIS_CHANNEL = "websocket_messages";

const httpServer = http.createServer(async function (req, res) {
    const indexfile = await fs.readFile(path.resolve('./index.html'), 'utf-8');

    // writeHead vs setHeader - writeHead sets the status code and headers at the same time, while setHeader only sets a single header. writeHead is typically used when you want to send a complete response with a specific status code and multiple headers, while setHeader is used when you want to set individual headers before sending the response.\

    res.writeHead(200, {'Content-Type': 'text/html'});
    return res.end(indexfile);
});

const wsServer = new WebSocketServer({server: httpServer});

// lets make sure our servers are subscribed
redisSubscribe.subscribe(REDIS_CHANNEL, function (message) {
  console.log("Message received from Redis channel:", message);
});
redisSubscribe.on("message", function (channel, message) {

  if(channel !== REDIS_CHANNEL) return; // just to be safe, we are checking if the message is coming from the correct channel, because we might have multiple channels in our application, so we want to make sure that we are only processing messages from the correct channel.

  console.log(`Message received from Redis channel ${channel}:`, message);  

  // now we need to broadcast this message to all the clients that are connected to the server, so we need to loop through all the clients and send the message to each client.
  wsServer.clients.forEach(function (client) {
    if (client.readyState === 1) { // check if the client is ready to receive messages
      client.send(message); // broadcast hogyaa sabko
    }
  });

});


wsServer.on("connection", function (websocket) {
  console.log("A new client connected!");

  websocket.on("message", async function (data) {
    console.log(`websocket message recieved `, data.toString());
    // websocket.send(data.toString()); - this wont work because actually what happened here was that we sended the data back to same client, 


    // but we want to send the data to all the clients that are connected to the server, so we need to loop through all the clients and send the data to each client.
    // wsServer.clients.forEach(function (client) {
    //   client.send(data.toString()); // broadcast hogyaa sabko
    // });




    // moving towards more better approach using redis pub/sub, so that we can scale our application horizontally, means we can have multiple instances of our server running and they can all communicate with each other using redis pub/sub.
    console.log("relaying message to redis broker");
    await redisPublish.publish(REDIS_CHANNEL, data.toString());
  });


});



httpServer.listen(PORT, () => {
  console.log(`HTTP server is listening on port ${PORT}, http://localhost:${PORT}`);
});

// status code : 101 means switching protocol, the server is switching to the WebSocket protocol as requested by the client. This status code is used during the initial handshake between the client and server when establishing a WebSocket connection.  



