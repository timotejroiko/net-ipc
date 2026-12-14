"use strict";

const { fork } = require("child_process");

const timeout = Number(process.env.NET_IPC_TEST_TIMEOUT ?? 60000);
if(!Number.isInteger(timeout) || timeout < 1 || timeout > 0x7fffffff) {
	throw new RangeError("NET_IPC_TEST_TIMEOUT must be between 1 and 2147483647 milliseconds");
}

const server = fork(`${__dirname}/server.js`);
let client;
let pending = 2;
const timer = setTimeout(() => {
	console.error(`Stress test made no progress for ${timeout}ms`);
	fail(1);
}, timeout);

function fail(code) {
	if(process.exitCode) { return; }
	clearTimeout(timer);
	process.exitCode = code || 1;
	server.kill();
	client?.kill();
}

function watch(child) {
	child.on("message", () => timer.refresh());
	child.once("error", error => {
		console.error(error);
		fail(1);
	});
	child.once("exit", code => {
		if(code !== 0 || !client) { fail(code); }
		else if(--pending === 0) { clearTimeout(timer); }
	});
}

watch(server);
server.once("message", ({ path, port, tlsPort }) => {
	if(process.exitCode) { return; }
	client = fork(`${__dirname}/client.js`, [path, String(port), String(tlsPort)]);
	watch(client);
});
