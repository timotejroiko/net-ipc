"use strict";

const { Server } = require("../index.js");

process.once("disconnect", () => process.exit(1));
const path = `net-ipc-test-${process.pid}`;
const socket = new Server({ path });
const tcp = new Server({ port: 0 });
const tls = new Server({ port: 0, tls: true, options: { pskCallback: () => Buffer.from("test"), ciphers: "PSK" } });
// 2.x selects the default pipe for port zero. Let Node assign both TCP ports.
tcp.options.path = tls.options.path = undefined;

Promise.all([socket.start(), tcp.start(), tls.start()]).then(() => {
	process.send({ path, port: tcp.server.address().port, tlsPort: tls.server.address().port });
}).catch(fail);

const received = {};
const batches = new WeakMap();

function fail(error) {
	console.error(error);
	process.exit(1);
}

for(const [name, server] of Object.entries({ socket, tcp, tls })) {
	server.on("error", fail);
	server.on("connect", (client, payload) => {
		console.log(`[${name}] connected ${client.id}: ${payload}`);
		const key = `${name} ${client.id} ${payload}`;
		received[key] = 0;
		client.connection.on("data", chunk => { received[key] += chunk.length; });
	});
	server.on("request", (message, reply) => reply(message).catch(fail));
	server.on("message", (message, client) => {
		if(message === "finish") {
			console.log("[SERVER] total bytes received per connection", received);
			process.exit();
		}
		if(message.test) {
			batches.set(client, { start: Date.now(), data: [] });
		} else if(message.data) {
			batches.get(client).data.push(message.data);
		} else if(message.done) {
			const { start, data } = batches.get(client);
			batches.delete(client);
			console.log(`[${name}] received ${data.length} messages in ${Date.now() - start}ms`);
			echo(client, data).catch(fail);
		}
	});
}

async function echo(client, data) {
	const start = Date.now();
	for(const message of data) {
		await client.send(message);
	}
	console.log(`[SERVER] sent ${data.length} messages in ${Date.now() - start}ms`);
}
