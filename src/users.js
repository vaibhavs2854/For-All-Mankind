// Users: who someone is across rooms and games, so their rating follows them.
//
// Your name IS your user: join any room, from any browser (incognito too),
// as "Vaibhav" and you're the same Vaibhav with the same rating. Names match
// ignoring case and extra spaces ("vaibhav " = "Vaibhav"). There's no
// password: anyone could type your name, which is fine among friends.
//
// Everything is kept in one JSON file (data/users.json) on the server,
// rewritten after each change with the same write-then-rename trick as the
// room files.
//
//   { users: { [userKey(name)]: { name, elo, games, wins, career, createdAt, lastSeen } } }
//
// `name` is how it was last typed; the key is the matching form. `career` is
// lifetime totals from every rated game (addCareer), for show only: it plays
// no part in the rating.

import fs from 'node:fs';
import path from 'node:path';

export const BASE_ELO = 1000;

// "  Vaibhav   Sharma " -> "vaibhav sharma"
export function userKey(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

// Lifetime totals plus one game's summary (mankindrules.js gameSummary):
// every number is added, nested objects key by key, so
// addCareer({ vp: 5, nukes: { launched: 1 } }, { vp: 3, nukes: { launched: 2, landed: 1 } })
//   -> { vp: 8, nukes: { launched: 3, landed: 1 } }. Doesn't change its inputs.
export function addCareer(career = {}, summary = {}) {
  const total = { ...career };
  for (const [key, value] of Object.entries(summary)) {
    total[key] = typeof value === 'number' ? (total[key] ?? 0) + value : addCareer(total[key], value);
  }
  return total;
}

export function createUserStore(file) {
  let users = {};
  try {
    users = JSON.parse(fs.readFileSync(file, 'utf8')).users ?? {};
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(`Couldn't read ${file}, starting with no users: ${err.message}`);
  }
  console.log(`Loaded ${Object.keys(users).length} user(s) from ${file}`);

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ users }, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  }

  return {
    // The user called `name`, created at BASE_ELO if they're new. Keeps the
    // latest spelling of the name for display.
    touch(name) {
      const key = userKey(name);
      const now = new Date().toISOString();
      users[key] ??= { name, elo: BASE_ELO, games: 0, wins: 0, createdAt: now };
      users[key].name = String(name).trim();
      users[key].lastSeen = now;
      save();
      return users[key];
    },

    get(name) {
      return users[userKey(name)];
    },

    // For the rating step: change fields on a user, then save.
    update(name, changes) {
      const user = users[userKey(name)];
      if (!user) return;
      Object.assign(user, changes);
      save();
    },
  };
}
