"use strict";

const assert = require("assert").strict;
const { Client } = require("../index.js");

process.once("disconnect", () => process.exit(1));
const path = process.argv[2];
const port = Number(process.argv[3]);
const count = Number(process.env.NET_IPC_TEST_COUNT);
const scaled = Number.isSafeInteger(count) && count > 0;
const tcp = { host: "localhost", port };
const cases = [];
for(const [name, endpoint] of [["socket", { path }], ["tcp", tcp]]) {
	for(const messagepack of [false, true]) {
		for(const compress of [false, true]) {
			const label = `${compress ? "compressed " : ""}${messagepack ? "messagepack " : ""}${name}`;
			cases.push([label, { ...endpoint, compress, messagepack }]);
		}
	}
}
cases.push(["tcp with tls", {
	host: "localhost",
	port: Number(process.argv[4]),
	tls: true,
	options: { pskCallback: () => ({ psk: Buffer.from("test"), identity: "test" }), ciphers: "PSK", checkServerIdentity: () => void 0 }
}]);

(async () => {
	let first;
	for(const [name, options] of cases) {
		const client = new Client({ ...options, reconnect: false });
		first ??= client;
		await client.connect(name);
		assert.equal(Boolean(client.connection.zlib), Boolean(options.compress), `${name}: fast-zlib negotiation failed`);
		assert.equal(Boolean(client.connection.msgpack), Boolean(options.messagepack), `${name}: msgpackr negotiation failed`);
		process.send("progress");
		await messageTest(client, name);
		await requestTest(client, `${name} request`);
	}
	await first.send("finish");

	process.exit();
})().catch(error => {
	console.error(error);
	process.exit(1);
});

async function messageTest(client, test) {
	console.log(`[CLIENT] starting ${test} test`);
	console.log("[CLIENT] generating random data");
	const data = new Array(scaled ? count : 9999).fill().map(() => randomObject(10));
	console.log("[CLIENT] sending data");
	await client.send({ test: `${data.length} random objects` });
	let timer = Date.now();
	for(let i = 0; i < data.length; i++) {
		await client.send({ data: data[i] });
		if(i % 256 === 0) { process.send("progress"); }
	}
	console.log(`[CLIENT] sent ${data.length} messages in ${Date.now() - timer}ms`);
	const received = [];
	let onMessage;
	const receivedAll = new Promise(resolve => {
		onMessage = message => {
			received.push(message);
			if(received.length % 256 === 0) { process.send("progress"); }
			if(received.length === data.length) { resolve(); }
		};
	});
	timer = Date.now();
	client.on("message", onMessage);
	try {
		await client.send({ done: true });
		await receivedAll;
	} finally {
		client.off("message", onMessage);
	}
	console.log(`[CLIENT] received ${received.length} messages in ${Date.now() - timer}ms`);
	assert.deepEqual(received, data);
	console.log("[CLIENT] no errors found\n");
}

async function requestTest(client, test) {
	console.log(`[CLIENT] starting ${test} test`);
	console.log("[CLIENT] generating random data");
	const data = new Array(scaled ? count : 1000).fill().map(() => randomObject(10));
	console.log(`[CLIENT] sending ${data.length} requests`);
	const times = [];
	const total = Date.now();
	const results = [];
	for(let i = 0; i < data.length; i++) {
		const time = Date.now();
		results.push(await client.request(data[i]));
		times.push(Date.now() - time);
		if(i % 256 === 0) { process.send("progress"); }
	}
	console.log(`[CLIENT] finished in ${Date.now() - total}ms, average response time of ${times.reduce((a, b) => a + b, 0) / times.length}ms`);
	console.log("[CLIENT] verifying data integrity");
	assert.deepEqual(results, data);
	console.log("[CLIENT] no errors found\n");
}

function randomObject(keys) {
	const obj = {};
	for(let i = 0; i < keys; i++) {
		const multibyte = String.fromCharCode(Math.ceil(Math.random() * (2 ** 15)));
		obj[Math.random().toString(36)] = Array(keys).fill().map(() => String.fromCharCode(Math.ceil(Math.random() * (2 ** 7)))).join("") + multibyte;
	}
	return obj;
}
