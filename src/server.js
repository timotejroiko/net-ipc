"use strict";

const net = require("net");
const tls = require("tls");
const Emitter = require("events");
const Connection = require("./connection.js");
const {
	normalizePath,
	Options,
	Events,
	ConnectionEvents,
	ServerEvents,
	ErrorMessages
} = require("./constants.js");

module.exports = class Server extends Emitter {
	constructor(options = {}) {
		super();
		this.options = {
			path: options.path,
			port: options.port,
			tls: Boolean(options.tls),
			options: options.options || {},
			listener: options.listenOptions || {},
			max: Number(options.max) > 0 ? Number(options.max) : void 0,
			retries: Number(options.retries) >= 0 ? Number(options.retries) : Options.DEFAULT_RETRIES,
			idGen: typeof options.generateID === "function" ? options.generateID : null
		};
		this.connections = [];
		this.server = null;
		if(!this.options.port && !this.options.path) { this.options.path = Options.DEFAULT_PATH; }
		if(typeof this.options.options !== "object") { throw new Error(ErrorMessages.BAD_OPTIONS); }
		if(this.options.max && !Number.isInteger(this.options.max)) { throw new Error(ErrorMessages.BAD_CONNECTIONS); }
		if(this.options.port && !Number.isInteger(this.options.port)) { throw new Error(ErrorMessages.BAD_PORT); }
		if(this.options.path && typeof this.options.path !== "string") { throw new Error(ErrorMessages.BAD_PATH); }
		if(this.options.path) { this.options.path = normalizePath(this.options.path); }
	}
	start() {
		return new Promise((ok, nope) => {
			if(this.server) {
				nope(new Error(ErrorMessages.SERVER_EXISTS));
				return;
			}
			const server = this.server = this.options.tls ? tls.createServer(this.options.options) : net.createServer(this.options.options);
			const fail = error => {
				this.server = null;
				nope(error);
			};
			const cancelled = () => nope(new Error(ErrorMessages.SERVER_CLOSED));
			server.once(ServerEvents.ERROR, fail);
			server.on(ServerEvents.ERROR, this._onerror.bind(this));
			server.once(ServerEvents.CLOSE, cancelled);
			server.once(ServerEvents.CLOSE, () => {
				if(this.server === server) { this._onclose(); }
			});
			server.on(this.options.tls ? ServerEvents.SECURECONNECTION : ServerEvents.CONNECTION, this._onconnection.bind(this));
			server.once(ServerEvents.LISTENING, () => {
				server.removeListener(ServerEvents.ERROR, fail);
				server.removeListener(ServerEvents.CLOSE, cancelled);
				this._onlistening();
				ok(this);
			});
			if(this.options.max) { server.maxConnections = this.options.max; }
			const listener = { ...this.options.listener };
			if(this.options.path) {
				delete listener.port;
				listener.path = this.options.path;
			} else {
				listener.port = this.options.port;
			}
			try {
				server.listen(listener);
			} catch(error) {
				fail(error);
			}
		});
	}
	async close(allowReconnect = false) {
		if(this.server) {
			this.server.close();
			await Promise.all(this.connections.map(client => client.close(ErrorMessages.SERVER_CLOSED, allowReconnect)));
		}
		return this;
	}
	async broadcast(data) {
		for(const c of this.connections.slice()) {
			await c.send(data).catch(e => this._onerror(e));
		}
	}
	survey(data, timeout = Options.DEFAULT_TIMEOUT) {
		if(!Number.isInteger(timeout)) { return Promise.reject(ErrorMessages.BAD_TIMEOUT); }
		return Promise.allSettled(this.connections.map(c => c.request(data, timeout)));
	}
	ping(data, timeout = Options.DEFAULT_TIMEOUT) {
		return Promise.allSettled(this.connections.map(c => c.ping(data, timeout)));
	}
	pause() {
		for(const c of this.connections) {
			c.pause();
		}
	}
	resume() {
		for(const c of this.connections) {
			c.resume();
		}
	}
	_onlistening() {
		let address = this.server.address();
		if(typeof address === "object") { address = `${address.address}:${address.port}`; }
		this.emit(Events.READY, address);
	}
	_onerror(e) {
		if(this.listenerCount(Events.ERROR)) {
			this.emit(Events.ERROR, e);
		}
	}
	_onclose() {
		this.server.removeAllListeners();
		this.server = null;
		this.emit(Events.CLOSE);
	}
	_onconnection(socket) {
		const client = new Connection(socket, this);
		client.id = this.options.idGen ? this.options.idGen() : client._nonce();
		const timer = setTimeout(() => {
			client.close().catch(() => socket.destroy());
		}, Options.DEFAULT_CONNECTIONTIMEOUT);
		const clear = () => clearTimeout(timer);
		socket.once(ConnectionEvents.CLOSE, clear);
		socket.once(ConnectionEvents.READY, extras => {
			socket.removeListener(ConnectionEvents.CLOSE, clear);
			clear();
			client.connectedAt = Date.now();
			this.connections.push(client);
			this.emit(Events.CONNECT, client, extras);
		});
	}
};
