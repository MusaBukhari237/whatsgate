// A simulated whatsapp-web.js for the tests. Control it over HTTP: /scan/<account>, /stall, /wrong, /logout.
import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
const live = {};
const users = { personal: '15550000001', business: '15550000002', temp: '15550000005', extra: '15550000006' };
const record = (entry) => appendFileSync(join(process.env.SIM_DIR, 'call-log'), JSON.stringify(entry) + '\n');
const chat = (id) => ({
  id: { _serialized: id }, name: 'Fixture ' + id, isGroup: id.endsWith('@g.us'), timestamp: 1,
  participants: [{ id: { _serialized: '15550000003@c.us' }, isAdmin: true }],
  fetchMessages: async () => [],
  leave: async () => record(['leave', id]),
  addParticipants: async (ids) => { record(['add', ids]); return {}; },
  removeParticipants: async (ids) => { record(['remove', ids]); return { status: 200 }; },
  promoteParticipants: async () => 'PromoteError: not an admin',
});
class Client extends EventEmitter {
  constructor({ authStrategy }) {
    super();
    this.authStrategy = authStrategy;
    this.name = authStrategy.id;
    this.dir = join(authStrategy.dataPath, 'session-' + this.name);
    const user = users[this.name];
    this.info = { wid: { user, _serialized: user + '@c.us' } };
    this.healthy = true;
  }
  async initialize() {
    live[this.name] = this;
    mkdirSync(this.dir, { recursive: true });
    if (existsSync(join(this.dir, 'linked'))) this.emit('ready');
    else this.emit('qr', 'fixture-qr');
  }
  scan() { writeFileSync(join(this.dir, 'linked'), ''); this.emit('authenticated'); this.emit('ready'); }
  async destroy() {}
  async getState() { return this.healthy ? 'CONNECTED' : null; }
  async getChats() { return [chat('15550000003@c.us'), chat('120000000000@g.us')]; }
  async getChatById(id) { return chat(id); }
  async getNumberId(number) { return { $1: number + '@c.us' }; }
  async getContactLidAndPhone([id]) { return [{ pn: id }]; }
  async getInviteInfo() { return { subject: 'Fixture group' }; }
  async acceptInvite(code) { record(['join', code]); return '120000000001@g.us'; }
  async createGroup(name, ids) { record(['create', name, ids]); return { gid: { _serialized: '120000000002@g.us' }, participants: {} }; }
  async sendSeen(id) { record(['seen', id]); return true; }
  async sendMessage(id, content) {
    if (content === 'unclear') throw new Error('Simulated network failure');
    record(['send', this.name, id, content]);
    return { id: { _serialized: 'fixture-message-id' } };
  }
  async getMessageById(id) {
    return {
      id: { _serialized: id, remote: '15550000003@c.us' }, fromMe: true, to: '15550000003@c.us', body: 'Old',
      react: async (emoji) => record(['react', emoji]),
      edit: async () => null,
      delete: async () => record(['delete', id]),
    };
  }
}
http.createServer((req, res) => {
  const [, command, name] = req.url.split('/');
  const client = live[name];
  if (command === 'scan') client.scan();
  if (command === 'stall') client.healthy = false;
  if (command === 'wrong') { users[name] = '15550000099'; client.info.wid.user = users[name]; client.emit('ready'); }
  if (command === 'logout') {
    // Mirrors the library: report the logout, delete the session, then fail on the closing page.
    client.emit('disconnected', 'LOGOUT');
    void client.authStrategy.logout().then(() => { throw new Error('Target closed'); });
  }
  res.end();
}).listen(Number(process.env.SIM_PORT), '127.0.0.1');
export default {
  Client,
  LocalAuth: class {
    constructor({ clientId, dataPath }) { this.id = clientId; this.dataPath = dataPath; }
    async logout() { throw new Error('EBUSY: resource busy or locked'); }
  },
  MessageMedia: { fromFilePath: (path) => ({ file: path }) },
};
