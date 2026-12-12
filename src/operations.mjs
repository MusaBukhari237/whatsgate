import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import whatsapp from 'whatsapp-web.js';
import { ready } from './accounts.mjs';
import { fail, idOf, log, required, root, state, within } from './common.mjs';
import { accountConfig, blocked, canRead, canWrite, defaultLimit } from './config.mjs';
import { timing } from './timing.mjs';

const db = new DatabaseSync(join(state, 'bridge.sqlite'));
db.exec(`CREATE TABLE IF NOT EXISTS actions (
  id TEXT PRIMARY KEY, created INTEGER NOT NULL, action TEXT NOT NULL, fingerprint TEXT NOT NULL,
  target TEXT NOT NULL, details TEXT NOT NULL, approvedBy TEXT NOT NULL, approval TEXT NOT NULL,
  status TEXT NOT NULL, result TEXT
)`);
if (db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('actions') WHERE name = 'account'").get()?.n === 0) {
  db.exec("ALTER TABLE actions ADD COLUMN account TEXT NOT NULL DEFAULT 'business'");
}
if (db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('actions') WHERE name = 'connection'").get()?.n === 0) {
  db.exec("ALTER TABLE actions ADD COLUMN connection TEXT");
}
db.exec(`
  UPDATE actions SET status = 'uncertain', result = 'The bridge stopped during this action.' WHERE status = 'sending';
`);

const limitOf = (value, fallback = 20) => (Number.isInteger(value) ? Math.min(Math.max(value, 1), 50) : fallback);
const describeChat = (chat) => ({ id: idOf(chat.id), name: chat.name, group: chat.isGroup });
const describeMessage = (message) => ({
  id: idOf(message.id), from: idOf(message.author ?? message.from), fromMe: message.fromMe,
  timestamp: message.timestamp, text: message.body, hasMedia: message.hasMedia, type: message.type,
});

// Blocklist checks. Chats can be phone IDs (123@c.us), private IDs (123@lid) or groups (123-456@g.us).
const lidNumbers = new Map();
async function numbersOf(client, ids) {
  const unknown = [...new Set(ids.filter((id) => id?.endsWith('@lid') && !lidNumbers.has(id)))];
  if (unknown.length) {
    const mapped = await client.getContactLidAndPhone(unknown).catch(() => []);
    unknown.forEach((id, index) => lidNumbers.set(id, mapped?.[index]?.pn?.split('@')[0]));
  }
  return ids.map((id) => (id?.endsWith('@g.us') ? id : id?.endsWith('@lid') ? lidNumbers.get(id) : id?.split('@')[0]));
}
async function blockedIds(client, account, kind, ids) {
  const list = blocked(account, kind);
  if (!list.size) return new Set();
  const keys = await numbersOf(client, ids);
  return new Set(ids.filter((_, index) => list.has(keys[index])));
}
async function guardRead(client, account, ids) {
  if ((await blockedIds(client, account, 'read', ids)).size) throw fail(403, 'The owner has hidden this chat from AI.');
}
async function guardSend(client, account, ids) {
  if ((await blockedIds(client, account, 'send', ids)).size) {
    throw fail(403, 'The owner has blocked AI from messaging this person or group. Do not try another way.');
  }
}

// A refusal means WhatsApp did not carry out the action, unlike an unclear outcome.
class Refused extends Error {}

async function chatFor(client, chatId) {
  const chat = await client.getChatById(required(chatId, 'chat ID'));
  if (!chat || idOf(chat.id) !== chatId) throw fail(404, 'Chat unavailable.');
  return chat;
}

async function groupFor(client, chatId) {
  const chat = await chatFor(client, chatId);
  if (!chat.isGroup) throw fail(400, 'This chat is not a group.');
  return chat;
}

async function messageInChat(client, chatId, messageId) {
  const message = await client.getMessageById(required(messageId, 'message ID', 350));
  const chats = message && [message.id.remote, message.fromMe ? message.to : message.from].map(idOf);
  if (!chats?.includes(chatId)) throw fail(404, 'Message unavailable in this chat.');
  return message;
}

async function resolveNumber(client, number) {
  if (typeof number !== 'string' || !/^\+?[1-9]\d{7,14}$/.test(number)) throw fail(400, 'Use an international phone number.');
  const digits = number.replace(/^\+/, '');
  const id = idOf(await client.getNumberId(digits));
  if (!id) throw fail(404, `+${digits} did not resolve to a WhatsApp user.`);
  return { id, number: '+' + digits };
}

async function recipient(client, args) {
  if ((args.chatId === undefined) === (args.number === undefined)) throw fail(400, 'Give exactly one of chatId or number.');
  if (args.number !== undefined) return resolveNumber(client, args.number);
  return describeChat(await chatFor(client, args.chatId));
}

function inviteCode(invite) {
  const match = /^(?:https:\/\/chat\.whatsapp\.com\/(?:invite\/)?)?([A-Za-z0-9]{16,32})\/?(?:\?\S*)?$/.exec(required(invite, 'invite link', 300).trim());
  if (!match) throw fail(400, 'Use a WhatsApp group invite link or its code.');
  return match[1];
}

// Stops a manipulated agent from sending sign-in files and keys out through WhatsApp.
async function sendableFile(input) {
  if (typeof input !== 'string' || !isAbsolute(input)) throw fail(400, 'Use an absolute file path.');
  const path = await realpath(input).catch(() => { throw fail(404, 'File unavailable.'); });
  const info = await stat(path);
  if (!info.isFile()) throw fail(400, 'The path is not a file.');
  if (info.size > 64 * 1024 * 1024) throw fail(413, 'Files are limited to 64 MiB.');
  const inside = (folder) => path.toLowerCase().startsWith(resolve(folder).toLowerCase() + sep);
  const privateFolders = ['.ssh', '.aws', '.azure', '.gnupg', '.config', '.claude', '.codex', '.t3/userdata/secrets', 'AppData/Roaming', 'AppData/Local/Google', 'AppData/Local/Microsoft']
    .map((folder) => join(homedir(), folder));
  const keyFile = /^\.env|\.(env|pem|key|pfx|p12|kdbx|ppk)$|^(id_rsa|id_ed25519|owner\.json|agent-token|\.npmrc|\.git-credentials)$/i.test(basename(path));
  if (!inside(join(state, 'downloads')) && (inside(root) || privateFolders.some(inside) || keyFile)) {
    throw fail(403, 'This file is in a protected location or looks like a credential, so the bridge will not send it.');
  }
  return { path, size: info.size };
}

// Remote AI apps cannot point at a file on this machine, so they send the file itself.
async function uploadedFile(args) {
  if (typeof args.data !== 'string' || args.data.length > 22_000_000) throw fail(413, 'Files sent as data are limited to 16 MiB.');
  const name = basename(required(args.filename, 'file name', 200)).replace(/[^\w.\- ]/g, '_');
  const buffer = Buffer.from(args.data, 'base64');
  if (!buffer.length) throw fail(400, 'The file data is empty or not base64.');
  const dir = await mkdtemp(join(state, 'uploads-'));
  const path = join(dir, name);
  await writeFile(path, buffer);
  return { path, size: buffer.length };
}

async function send(client, chatId, content, options) {
  const message = await client.sendMessage(chatId, content, { sendSeen: false, linkPreview: false, ...options });
  const messageId = idOf(message?.id);
  if (!messageId) throw new Error('WhatsApp returned no message ID.');
  return { messageId };
}

async function quoteOptions(client, chatId, messageId) {
  if (messageId === undefined) return {};
  const quoted = await messageInChat(client, chatId, messageId);
  return { quotedMessageId: idOf(quoted.id), ignoreQuoteErrors: false };
}

// Each entry validates its input and returns what will happen before anything is changed.
const prepare = {
  async send_message(client, args) {
    const target = await recipient(client, args);
    const text = required(args.text, 'message text', 4000);
    const options = await quoteOptions(client, target.id, args.replyToMessageId);
    return { target, details: { text, replyTo: args.replyToMessageId }, run: () => send(client, target.id, text, options) };
  },
  async send_file(client, args) {
    const target = await recipient(client, args);
    const file = args.data !== undefined ? await uploadedFile(args) : await sendableFile(args.path);
    const caption = args.caption === undefined ? undefined : required(args.caption, 'caption', 4000);
    const asDocument = args.asDocument === true;
    return {
      target,
      details: { path: file.path, size: file.size, caption, asDocument },
      run: () => send(client, target.id, whatsapp.MessageMedia.fromFilePath(file.path), { caption, sendMediaAsDocument: asDocument }),
    };
  },
  async edit_message(client, args) {
    const target = describeChat(await chatFor(client, args.chatId));
    const message = await messageInChat(client, target.id, args.messageId);
    if (!message.fromMe) throw fail(403, 'Only your own messages can be edited.');
    const text = required(args.text, 'message text', 4000);
    return {
      target,
      details: { messageId: args.messageId, before: message.body?.slice(0, 500), text },
      run: async () => {
        if (!await message.edit(text, { linkPreview: false })) throw new Refused('WhatsApp did not allow this edit. It may be too old.');
      },
    };
  },
  async delete_message(client, args) {
    const target = describeChat(await chatFor(client, args.chatId));
    const message = await messageInChat(client, target.id, args.messageId);
    if (typeof args.forEveryone !== 'boolean') throw fail(400, 'State whether to delete for everyone.');
    return {
      target,
      details: { messageId: args.messageId, forEveryone: args.forEveryone, text: message.body?.slice(0, 500) },
      run: async () => {
        await message.delete(args.forEveryone);
        // The library silently deletes only locally when revoking is not allowed.
        if (args.forEveryone && (await client.getMessageById(args.messageId))?.type !== 'revoked') {
          throw new Error('Deletion for everyone could not be confirmed.');
        }
      },
    };
  },
  async react(client, args) {
    const target = describeChat(await chatFor(client, args.chatId));
    const message = await messageInChat(client, target.id, args.messageId);
    const emoji = required(args.emoji, 'reaction', 24);
    return {
      target,
      details: { messageId: args.messageId, emoji, text: message.body?.slice(0, 500) },
      run: () => message.react(emoji),
    };
  },
  async mark_read(client, args) {
    const target = describeChat(await chatFor(client, args.chatId));
    return {
      target,
      details: {},
      run: async () => { if (!await client.sendSeen(target.id)) throw new Error('Missing read confirmation.'); },
    };
  },
  async join_group(client, args) {
    const code = inviteCode(args.invite);
    const info = await client.getInviteInfo(code);
    return {
      target: { name: info?.subject, invite: code, chatId: idOf(info?.id) },
      details: {},
      run: async () => ({ chatId: await client.acceptInvite(code) }),
    };
  },
  async leave_group(client, args) {
    const group = await groupFor(client, args.chatId);
    return { target: describeChat(group), details: {}, run: () => group.leave() };
  },
  async create_group(client, args) {
    const name = required(args.name, 'group name', 100);
    if (!Array.isArray(args.numbers) || !args.numbers.length || args.numbers.length > 30) throw fail(400, 'Give 1 to 30 phone numbers.');
    const members = [];
    for (const number of args.numbers) members.push(await resolveNumber(client, number));
    return {
      target: { name },
      memberIds: members.map((member) => member.id),
      details: { members: members.map((member) => member.number) },
      run: async () => {
        const result = await client.createGroup(name, members.map((member) => member.id));
        if (typeof result === 'string') throw new Refused(result);
        return { chatId: idOf(result.gid), participants: result.participants };
      },
    };
  },
  async group_members(client, args) {
    const group = await groupFor(client, args.chatId);
    const change = args.change;
    if (!['add', 'remove', 'promote', 'demote'].includes(change)) throw fail(400, 'Choose add, remove, promote or demote.');
    if (!Array.isArray(args.members) || !args.members.length || args.members.length > 30) throw fail(400, 'Give 1 to 30 members.');
    const present = new Set(group.participants.map((participant) => idOf(participant.id)));
    const ids = [];
    for (const member of args.members) {
      const id = /^\d+@(c\.us|lid)$/.test(member) ? member : (await resolveNumber(client, member)).id;
      if (change !== 'add') {
        const [mapped] = await client.getContactLidAndPhone([id]);
        if (![id, mapped?.lid, mapped?.pn].some((value) => present.has(value))) throw fail(404, `${member} is not in this group.`);
      }
      ids.push(id);
    }
    return {
      target: describeChat(group),
      memberIds: change === 'add' ? ids : [],
      details: { change, members: args.members },
      run: async () => {
        const result = await group[`${change}Participants`](ids);
        if (typeof result === 'string') throw new Refused(result);
        return result;
      },
    };
  },
};

let queue = Promise.resolve();
let lastWrite = 0;

// Every ID a change touches, for the blocklist.
function touched(job) {
  const ids = [job.target.id, job.target.chatId, ...(job.memberIds ?? [])];
  return ids.filter(Boolean);
}

async function write(args, context = {}) {
  const account = args.account;
  if (!accountConfig(account)) throw fail(400, 'Unknown account.');
  if (!canWrite(account)) throw fail(403, `The owner has not allowed AI to send or change anything on ${accountConfig(account).label}.`);
  if (context.ownerApproved) {
    args = { ...args, approvedBy: 'owner_app', approval: `Approved by the owner in the Whatsgate app (request ${context.ownerApproved})` + (args.approval ? `. AI said: ${String(args.approval).slice(0, 600)}` : '') };
  } else if (!['user', 'senior_model'].includes(args.approvedBy) || typeof args.approval !== 'string' ||
      !args.approval.trim() || args.approval.length > 1000) {
    throw fail(400, 'Get approval first: confirm with the user in chat (or a senior model review for small models), then state it in approvedBy and approval.');
  }
  if (!Object.hasOwn(prepare, args.action)) throw fail(400, 'Unknown action.');
  const client = ready(account);
  const job = await prepare[args.action](client, args);
  await guardSend(client, account, touched(job));
  const target = JSON.stringify(job.target);
  const details = JSON.stringify(job.details);
  const fingerprint = JSON.stringify([account, args.action, job.target.id ?? job.target, job.details]);

  // No await from here to the insert, so two identical calls cannot both pass these checks.
  const now = Date.now();
  const repeated = db.prepare(`SELECT id, status FROM actions WHERE fingerprint = ? AND
    (status = 'sending' OR (status = 'done' AND created > ?) OR (status = 'uncertain' AND created > ?))`)
    .get(fingerprint, now - timing.duplicateWindow, now - 24 * 3_600_000);
  if (repeated && (args.repeat !== true || repeated.status === 'sending')) {
    throw fail(409, `This exact action was already submitted (request ${repeated.id}, ${repeated.status}). ` +
      'Check the chat first. Only if the user wants it done again, resend with repeat: true.');
  }
  const { recent } = db.prepare("SELECT COUNT(*) AS recent FROM actions WHERE account = ? AND created > ? AND status != 'failed'")
    .get(account, now - timing.rateWindow);
  const max = accountConfig(account).limit ?? defaultLimit;
  if (recent >= max) {
    throw fail(429, `Safety limit reached: ${max} actions on this account in ${Math.round(timing.rateWindow / 60_000)} minutes. Tell the user.`);
  }
  const id = randomUUID();
  db.prepare(`INSERT INTO actions (id, created, action, fingerprint, target, details, approvedBy, approval, status, result, account, connection)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sending', NULL, ?, ?)`)
    .run(id, now, args.action, fingerprint, target, details, args.approvedBy, args.approval, account, context.connectionName ?? null);

  const outcome = queue.then(async () => {
    let status = 'done';
    let result;
    try {
      await sleep(Math.max(0, lastWrite + timing.writeGap - Date.now()));
      try {
        if (ready(account) !== client) throw new Error('The connection changed.');
        if (!canWrite(account)) throw new Error('The owner turned off sending on this account.');
      } catch (error) {
        throw new Refused(`Nothing was done: ${error.message}`);
      }
      result = await within(Promise.resolve(job.run()), timing.writeTimeout);
    } catch (error) {
      status = error instanceof Refused ? 'failed' : 'uncertain';
      result = status === 'failed' ? error.message : 'Check the chat on the phone before trying again.';
      log(`${args.action} ${status}: ${error.message}`);
    }
    lastWrite = Date.now();
    db.prepare('UPDATE actions SET status = ?, result = ? WHERE id = ?').run(status, JSON.stringify(result ?? null), id);
    return { id, status, target: job.target, result };
  });
  queue = outcome.catch(() => {});
  return outcome;
}

export function history(limit, accounts) {
  const rows = db.prepare('SELECT id, created, account, connection, action, target, details, approvedBy, approval, status, result FROM actions ORDER BY created DESC LIMIT ?')
    .all(accounts ? 200 : limitOf(limit, 30))
    .filter((row) => !accounts || accounts.includes(row.account))
    .slice(0, accounts ? limitOf(limit) : 200);
  return rows
    .map((row) => ({ ...row, target: JSON.parse(row.target), details: JSON.parse(row.details), result: JSON.parse(row.result ?? 'null') }));
}

// Permission checks for each AI connection happen in tools.mjs before this runs.
export async function operate(op, args, context = {}) {
  if (op === 'write') return write(args, context);
  const account = args.account;
  if (!accountConfig(account)) throw fail(400, 'Unknown account.');
  // Send-only accounts may list chat names to find a recipient, but not read anything.
  if (!canRead(account) && !(op === 'list_chats' && canWrite(account))) {
    throw fail(403, `The owner has not allowed AI to read ${accountConfig(account).label}.`);
  }
  const client = ready(account);
  const limit = limitOf(args.limit);
  // Messages from hidden people or in hidden chats are left out.
  const visible = async (messages) => {
    const ids = messages.flatMap((message) => [idOf(message.id?.remote ?? message.from), idOf(message.author ?? message.from)]);
    const hidden = await blockedIds(client, account, 'read', ids);
    return messages.filter((message) => !hidden.has(idOf(message.id?.remote ?? message.from)) && !hidden.has(idOf(message.author ?? message.from)));
  };
  switch (op) {
    case 'list_chats': {
      const query = args.query === undefined ? undefined : required(args.query, 'query').toLowerCase();
      const chats = (await client.getChats())
        .filter((chat) => !query || `${chat.name ?? ''} ${idOf(chat.id)}`.toLowerCase().includes(query));
      const hidden = await blockedIds(client, account, 'read', chats.map((chat) => idOf(chat.id)));
      return chats.filter((chat) => !hidden.has(idOf(chat.id)))
        .sort((a, b) => b.timestamp - a.timestamp).slice(0, limit).map(describeChat);
    }
    case 'search': {
      const options = { limit };
      if (args.chatId) {
        options.chatId = required(args.chatId, 'chat ID');
        await guardRead(client, account, [options.chatId]);
      }
      return (await visible(await client.searchMessages(required(args.query, 'query'), options))).map(describeMessage);
    }
    case 'read': {
      const chat = await chatFor(client, args.chatId);
      await guardRead(client, account, [idOf(chat.id)]);
      return (await visible(await chat.fetchMessages({ limit }))).map(describeMessage);
    }
    case 'group_info': {
      const group = await groupFor(client, args.chatId);
      await guardRead(client, account, [idOf(group.id)]);
      const ids = group.participants.map((member) => idOf(member.id));
      const hidden = await blockedIds(client, account, 'read', ids);
      return {
        ...describeChat(group),
        description: group.description,
        members: group.participants.filter((member) => !hidden.has(idOf(member.id)))
          .map((member) => ({ id: idOf(member.id), admin: Boolean(member.isAdmin || member.isSuperAdmin) })),
      };
    }
    case 'invite_info': {
      const info = await client.getInviteInfo(inviteCode(args.invite));
      return { name: info?.subject, description: info?.desc, size: info?.size, id: idOf(info?.id) };
    }
    case 'download': {
      const chat = await chatFor(client, args.chatId);
      await guardRead(client, account, [idOf(chat.id)]);
      const message = await messageInChat(client, idOf(chat.id), args.messageId);
      if (!(await visible([message])).length) throw fail(403, 'The owner has hidden this person from AI.');
      if (!message.hasMedia) throw fail(404, 'Attachment unavailable.');
      const media = await message.downloadMedia();
      if (!media?.data) throw fail(404, 'Attachment unavailable from this linked device.');
      if (media.data.length > 35_000_000) throw fail(413, 'Attachment exceeds the 25 MiB download limit.');
      const dir = join(state, 'downloads', args.account);
      mkdirSync(dir, { recursive: true });
      const extension = {
        'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
        'video/mp4': '.mp4', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3',
        'application/pdf': '.pdf',
      }[media.mimetype.split(';')[0]] ?? '.bin';
      const path = join(dir, randomUUID() + extension);
      writeFileSync(path, Buffer.from(media.data, 'base64'), { flag: 'wx' });
      const result = { path, mimetype: media.mimetype, originalName: media.filename, size: Math.floor(media.data.length * 3 / 4) };
      // AI apps on another machine cannot open the saved path, so they can ask for the data itself.
      if (args.includeData === true) {
        if (media.data.length > 14_000_000) throw fail(413, 'Attachments returned as data are limited to 10 MiB. Ask the owner for the file instead.');
        result.data = media.data;
      }
      return result;
    }
    default:
      throw fail(404, 'Unknown operation.');
  }
}
