"use strict";

const { fork } = require("child_process");

const server = fork(`${__dirname}/server.js`);
let client;
let pending = 2;
const timer = setTimeout(() => {
	console.error("Stress test timed out");
	fail(1);
}, 60000);

function fail(code) {
	if(process.exitCode) { return; }
	clearTimeout(timer);
	process.exitCode = code || 1;
	server.kill();
	client?.kill();
}

function watch(child) {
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
