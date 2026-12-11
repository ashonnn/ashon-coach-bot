/**
 * Ashon Coach — Cloudflare Workers нұсқасы (тегін, 24/7, компьютерсіз).
 *
 * Екі кіріс нүктесі бар:
 *   fetch()     — Telegram webhook: сіз ботқа жазғанда іске қосылады
 *   scheduled() — Cron: күніне 4 рет өзі іске қосылады (wrangler.toml)
 *
 * Құпиялар (wrangler secret арқылы, кодта жоқ):
 *   BOT_TOKEN       — Telegram бот токені
 *   WEBHOOK_SECRET  — Telegram-нан келгенін тексеретін құпия сөз
 */

// ---------- Апталық жоспар (0 = дүйсенбі ... 6 = жексенбі) ----------

const PYTHON = "🐍 Python: 2 сағат (теория + 10 есеп)";
const ENGLISH = "🇬🇧 Ағылшын: 1 плейлист-сабақ + English Galaxy + 20 жаңа сөз";
const MASTERS = "🎓 Магистратура: 1 сағат (NLP қайталау / мақала)";
const PULLUPS = "💪 Турник: 5 подход × 6 рет";
const PULLUPS_TEST = "💪 Турник: максимумды тексеру (нәтижесін /report-қа жаз)";
const CHESS = "♟️ Шахмат: 20 puzzle";
const CODEFORCES = "💻 Codeforces: 2 есеп (рейтинг 800)";

const WEEKLY_PLAN = [
  [PYTHON, ENGLISH, MASTERS, PULLUPS, CHESS],      // Дс
  [PYTHON, ENGLISH, MASTERS, CODEFORCES],          // Сс
  [PYTHON, ENGLISH, MASTERS, PULLUPS, CHESS],      // Ср
  [PYTHON, ENGLISH, MASTERS, CODEFORCES],          // Бс
  [PYTHON, ENGLISH, MASTERS, PULLUPS, CHESS],      // Жм
  [PYTHON, ENGLISH, PULLUPS_TEST, CODEFORCES],     // Сн
  ["🔁 Аптаның ағылшын сөздерін қайталау",          // Жс
   "📊 Апталық қорытынды: /stats қарап, келесі аптаны ойлау"],
];
const WEEKDAYS = ["Дс", "Сс", "Ср", "Бс", "Жм", "Сн", "Жс"];

// ---------- Уақыт (Қазақстан, UTC+5) ----------

const OFFSET_MS = 5 * 60 * 60 * 1000;

function kzDate(daysBack = 0) {
  return new Date(Date.now() + OFFSET_MS - daysBack * 86400000).toISOString().slice(0, 10);
}

function weekdayOf(day) {
  // JS: 0 = жексенбі. Бізге 0 = дүйсенбі керек.
  return (new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7;
}

// ---------- Telegram ----------

async function tg(env, method, body) {
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!data.ok) console.error("Telegram error", method, data.description);
  return data;
}

async function sendToOwner(env, text) {
  const owner = await getSetting(env, "owner_chat_id");
  if (owner) await tg(env, "sendMessage", { chat_id: Number(owner), text });
}

// ---------- Дерекқор (D1) ----------

async function getSetting(env, key) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row ? row.value : null;
}

async function setSetting(env, key, value) {
  await env.DB.prepare(
    "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).bind(key, String(value)).run();
}

/** Күннің тапсырмаларын жасайды (бір рет қана): қарыздар + жоспар. */
async function ensureDay(env, day) {
  const claim = await env.DB.prepare("INSERT OR IGNORE INTO days(day) VALUES(?)").bind(day).run();
  if (claim.meta.changes === 0) return; // бұрын жасалған

  const { results: old } = await env.DB.prepare(
    "SELECT id, text FROM tasks WHERE day < ? AND status = 'todo' ORDER BY id"
  ).bind(day).all();

  const statements = [];
  for (const row of old) {
    statements.push(env.DB.prepare("UPDATE tasks SET status = 'moved' WHERE id = ?").bind(row.id));
    statements.push(env.DB.prepare("INSERT INTO tasks(day, text, carried) VALUES(?, ?, 1)").bind(day, row.text));
  }
  for (const text of WEEKLY_PLAN[weekdayOf(day)]) {
    statements.push(env.DB.prepare("INSERT INTO tasks(day, text) VALUES(?, ?)").bind(day, text));
  }
  if (statements.length) await env.DB.batch(statements);
}

async function getTasks(env, day) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM tasks WHERE day = ? AND status != 'moved' ORDER BY id"
  ).bind(day).all();
  return results;
}

/** [орындалғаны, барлығы] — қарызға көшкендер де «барлығына» кіреді. */
async function daySummary(env, day) {
  const { results } = await env.DB.prepare("SELECT status FROM tasks WHERE day = ?").bind(day).all();
  return [results.filter((r) => r.status === "done").length, results.length];
}

async function hasReport(env, day) {
  return (await env.DB.prepare("SELECT 1 FROM reports WHERE day = ?").bind(day).first()) !== null;
}

// ---------- Мәтін ----------

function formatTasks(tasks) {
  if (!tasks.length) return "Бүгін тапсырма жоқ.";
  return tasks
    .map((t, i) => `${t.status === "done" ? "✅" : "⬜"} ${i + 1}. ${t.text}${t.carried ? "  ⚠️ ҚАРЫЗ" : ""}`)
    .join("\n");
}

function progressBar(done, total, width = 10) {
  const filled = total === 0 ? 0 : Math.floor((done * width) / total);
  return "█".repeat(filled) + "░".repeat(width - filled) + ` ${done}/${total}`;
}

const left = (tasks) => tasks.filter((t) => t.status !== "done").length;

// ---------- Қаржы ----------

// Бірінші сөз (кіші әріппен) → санат. Тізімде жоқ сөз сол күйінде санат болады.
const CATEGORY_WORDS = {
  "тамақ": "Тамақ", "шаурма": "Тамақ", "кафе": "Тамақ", "wolt": "Тамақ", "обед": "Тамақ",
  "азық": "Азық-түлік", "продукт": "Азық-түлік", "дүкен": "Азық-түлік", "магазин": "Азық-түлік", "су": "Азық-түлік",
  "такси": "Көлік", "көлік": "Көлік", "автобус": "Көлік", "indrive": "Көлік", "жол": "Көлік",
  "пәтер": "Пәтер ақысы", "квартира": "Пәтер ақысы", "аренда": "Пәтер ақысы",
  "байланыс": "Байланыс", "телефон": "Байланыс", "интернет": "Байланыс", "altel": "Байланыс",
  "ойын": "Ойындар", "faceit": "Ойындар", "cs": "Ойындар", "steam": "Ойындар",
  "кино": "Ойын-сауық", "демалыс": "Ойын-сауық",
  "киім": "Киім / заттар", "зат": "Киім / заттар",
  "білім": "Білім / AI", "курс": "Білім / AI", "кітап": "Білім / AI", "ai": "Білім / AI", "gpt": "Білім / AI",
  "денсаулық": "Денсаулық / спорт", "дәрі": "Денсаулық / спорт", "аптека": "Денсаулық / спорт", "спорт": "Денсаулық / спорт",
  "мама": "Отбасы", "отбасы": "Отбасы", "үй": "Отбасы",
  "қарыз": "Қарыз",
  "айлық": "Айлық (колледж)", "зарплата": "Айлық (колледж)",
  "стипендия": "Стипендия", "степуха": "Стипендия",
  "табыс": "Қосымша табыс", "фриланс": "Қосымша табыс",
};

/** "-2 500 тамақ шаурма" → {amount: -2500, category: "Тамақ", note: "шаурма"} */
function parseMoney(text) {
  const m = text.trim().match(/^([+-])\s*(\d[\d\s]*(?:[.,]\d{1,2})?)\s*(?:₸|тг|тенге)?\s*(.*)$/i);
  if (!m) return null;
  const amount = Number(m[2].replace(/\s/g, "").replace(",", ".")) * (m[1] === "-" ? -1 : 1);
  if (!amount) return null;
  const words = m[3].trim().split(/\s+/).filter(Boolean);
  const first = (words[0] || "").toLowerCase();
  const known = CATEGORY_WORDS[first];
  const category = known || (first ? first[0].toUpperCase() + first.slice(1) : (amount > 0 ? "Кіріс" : "Басқа"));
  return { amount, category, note: words.slice(1).join(" ") };
}

const tenge = (n) => `${Math.round(n).toLocaleString("ru-RU").replace(/,/g, " ")} ₸`;

async function moneySummary(env, fromDay, toDay) {
  const { results } = await env.DB.prepare(
    "SELECT category, SUM(amount) AS total, COUNT(*) AS n FROM money WHERE day BETWEEN ? AND ? GROUP BY category ORDER BY total"
  ).bind(fromDay, toDay).all();
  const income = results.filter((r) => r.total > 0).reduce((s, r) => s + r.total, 0);
  const expense = results.filter((r) => r.total < 0).reduce((s, r) => s + r.total, 0);
  return { rows: results, income, expense };
}

/** Санаттар бойынша ▓ жолақтар. */
function categoryBars(rows) {
  const spend = rows.filter((r) => r.total < 0);
  if (!spend.length) return [];
  const max = -spend[0].total;
  return ["", "Шығыс санаттары:", ...spend.map((r) =>
    `${"▓".repeat(Math.max(1, Math.round((-r.total / max) * 8)))} ${r.category}: ${tenge(-r.total)}`)];
}

/** Соңғы 7 күннің қорытындысы + алдыңғы 7 күнмен салыстыру. */
async function weekReport(env, title) {
  const from = kzDate(6), to = kzDate(0);
  const week = await moneySummary(env, from, to);
  const prev = await moneySummary(env, kzDate(13), kzDate(7));
  const lines = [
    `${title} (${from.slice(8)}.${from.slice(5, 7)}–${to.slice(8)}.${to.slice(5, 7)})`,
    `🟢 Кіріс:  ${tenge(week.income)}`,
    `🔴 Шығыс: ${tenge(-week.expense)}`,
    `= Қалды:  ${tenge(week.income + week.expense)}`,
  ];
  if (prev.expense < 0) {
    const diff = Math.round(((week.expense - prev.expense) / -prev.expense) * -100);
    lines.push(`Өткен аптамен салыстырғанда шығыс: ${diff > 0 ? "+" : ""}${diff}% ${diff > 0 ? "📈" : "📉"}`);
  }
  lines.push(...categoryBars(week.rows));
  return lines.join("\n");
}

async function todaySpent(env, day) {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM money WHERE day = ? AND amount < 0")
    .bind(day).first();
  return row.s;
}

// ---------- Командалар ----------

async function handleCommand(env, chatId, text) {
  const firstWord = text.split(/\s+/)[0];
  const command = firstWord.split("@")[0].toLowerCase();
  const args = text.slice(firstWord.length).trim();
  const reply = (message) => tg(env, "sendMessage", { chat_id: chatId, text: message });

  const owner = await getSetting(env, "owner_chat_id");
  if (command === "/start") {
    if (!owner) {
      await setSetting(env, "owner_chat_id", chatId);
      return reply(
        "Сәлем, Айбек! Мен — сенің жаттықтырушыңмын. 💪\n\n" +
        "Енді мен бұлтта тұрамын — компьютер өшік болса да жазамын:\n" +
        "08:00 — тапсырмалар\n13:00 — түскі тексеру\n19:00 — кешкі тексеру\n21:00 — есеп жоқ болса, ескерту\n\n" +
        "Орындалмаған тапсырма ертеңге ҚАРЫЗ болып көшеді. Сылтау қабылданбайды.\n\nБастайық: /today"
      );
    }
    return reply(String(chatId) === owner ? "Мен осындамын. Бүгінгі жоспар: /today" : "Бұл — жеке бот. Кешіріңіз.");
  }
  if (String(chatId) !== owner) return; // бөтен адамдарға жауап жоқ

  const day = kzDate();
  await ensureDay(env, day);

  // Қаржы жазбасы: "-2500 тамақ шаурма" / "+81000 айлық"
  if (/^[+-]/.test(text.trim())) {
    const entry = parseMoney(text);
    if (!entry) return reply("Түсінбедім. Мысал:\n-2500 тамақ шаурма\n+81000 айлық");
    await env.DB.prepare("INSERT INTO money(day, amount, category, note) VALUES(?, ?, ?, ?)")
      .bind(day, entry.amount, entry.category, entry.note).run();
    const spent = await todaySpent(env, day);
    const sign = entry.amount > 0 ? "🟢 Кіріс" : "🔴 Шығыс";
    return reply(
      `${sign}: ${tenge(Math.abs(entry.amount))} — ${entry.category}${entry.note ? ` (${entry.note})` : ""}\n` +
      `Бүгінгі шығыс: ${tenge(-spent)}\n\nҚате болса: /undo`
    );
  }

  if (command === "/undo") {
    const last = await env.DB.prepare("SELECT * FROM money WHERE source = 'telegram' ORDER BY id DESC LIMIT 1").first();
    if (!last) return reply("Өшіретін жазба жоқ.");
    await env.DB.prepare("DELETE FROM money WHERE id = ?").bind(last.id).run();
    return reply(`🗑 Өшірілді: ${last.amount > 0 ? "+" : "−"}${tenge(Math.abs(last.amount))} — ${last.category} (${last.day})`);
  }

  if (command === "/money" && /^(week|апта)$/i.test(args)) {
    return reply(await weekReport(env, "📅 Соңғы 7 күн"));
  }

  if (command === "/money") {
    const monthStart = day.slice(0, 8) + "01";
    const month = await moneySummary(env, monthStart, day);
    const today = await moneySummary(env, day, day);
    const { results: recent } = await env.DB.prepare(
      "SELECT day, amount, category, note FROM money WHERE source = 'telegram' ORDER BY id DESC LIMIT 5"
    ).all();
    const lines = [
      `💰 Бүгін: кіріс ${tenge(today.income)}, шығыс ${tenge(-today.expense)}`,
      "",
      `📅 Осы ай (${monthStart.slice(5, 7)}.${monthStart.slice(0, 4)}):`,
      `🟢 Кіріс:  ${tenge(month.income)}`,
      `🔴 Шығыс: ${tenge(-month.expense)}`,
      `= Қалды:  ${tenge(month.income + month.expense)}`,
    ];
    lines.push(...categoryBars(month.rows));
    if (recent.length) {
      lines.push("", "Соңғы жазбалар:");
      for (const r of recent) lines.push(`${r.day.slice(8)}.${r.day.slice(5, 7)}  ${r.amount > 0 ? "+" : "−"}${tenge(Math.abs(r.amount))} ${r.category}${r.note ? " · " + r.note : ""}`);
    }
    return reply(lines.join("\n"));
  }

  if (command === "/today") {
    return reply(`📋 Бүгінгі тапсырмалар:\n\n${formatTasks(await getTasks(env, day))}\n\nОрындасаң: /done 1  (бірнешеуі: /done 1 3)`);
  }

  if (command === "/done") {
    const tasks = await getTasks(env, day);
    const numbers = args.split(/\s+/).filter(Boolean).map(Number);
    if (!numbers.length || numbers.some((n) => !Number.isInteger(n) || n < 1 || n > tasks.length)) {
      return reply(`Қолдану: /done 1  (1-ден ${tasks.length}-ге дейін)`);
    }
    await env.DB.batch(numbers.map((n) =>
      env.DB.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").bind(tasks[n - 1].id)));
    const updated = await getTasks(env, day);
    const remaining = left(updated);
    return reply(formatTasks(updated) + (remaining === 0
      ? "\n\n🔥 Бүгінгі жоспар толық орындалды! Енді /report жаз."
      : `\n\nҚалды: ${remaining}. Тоқтама.`));
  }

  if (command === "/report") {
    if (!args) return reply("Есепті команданың артынан жаз:\n/report бүгін 12 есеп шығардым, 3-сабақты көрдім...");
    await env.DB.prepare("INSERT OR REPLACE INTO reports(day, text) VALUES(?, ?)").bind(day, args).run();
    const remaining = left(await getTasks(env, day));
    return reply(remaining === 0
      ? "Есеп қабылданды. ✅ Бәрі орындалды. Жарайсың.\nБүгін Faceit-ке рұқсат 🎮"
      : `Есеп қабылданды. Бірақ ${remaining} тапсырма орындалмады. ❌\n` +
        "Олар ертеңге ҚАРЫЗ болып көшеді. Faceit бүгін жоқ.\nЕртең таңертең бірінші соларды жабасың.");
  }

  if (command === "/stats") {
    const lines = ["📊 Соңғы 7 күн:\n"];
    let allDone = 0, all = 0;
    for (let back = 6; back >= 0; back--) {
      const d = kzDate(back);
      const [done, total] = await daySummary(env, d);
      allDone += done; all += total;
      lines.push(`${WEEKDAYS[weekdayOf(d)]} ${d.slice(8, 10)}.${d.slice(5, 7)}  ${progressBar(done, total)}`);
    }
    lines.push(`\nБарлығы: ${progressBar(allDone, all)}`);
    return reply(lines.join("\n"));
  }

  return reply(
    "📋 Даму:\n/today — бүгінгі тапсырмалар\n/done 1 — орындалды\n/report ... — кешкі есеп\n/stats — 7 күн\n\n" +
    "💰 Қаржы:\n-2500 тамақ шаурма — шығыс\n+81000 айлық — кіріс\n/money — бүгін және осы ай\n/money week — соңғы 7 күн\n/undo — соңғы жазбаны өшіру"
  );
}

// ---------- Кесте ----------

async function runSchedule(env, cron) {
  const day = kzDate();
  await ensureDay(env, day);
  const tasks = await getTasks(env, day);
  const remaining = left(tasks);

  if (cron === "0 3 * * *") {          // 08:00
    await sendToOwner(env,
      `☀️ Қайырлы таң, Айбек! Ұйқы қанды ма? Онда бастаймыз.\n\n${formatTasks(tasks)}\n\n` +
      "Python-нан баста. Телефонды былай қой. 📵\nОрындасаң: /done 1");
  } else if (cron === "0 8 * * *") {   // 13:00
    await sendToOwner(env, remaining === 0
      ? "🍽 Түскі тексеру: бәрі орындалып қойған! Керемет. 🔥"
      : `🍽 Түскі тексеру. Күннің жартысы өтті.\n\n${formatTasks(tasks)}\n\n` +
        `${remaining} тапсырма қалды. Тамақтан кейін бірден жалғастыр.`);
  } else if (cron === "0 14 * * *") {  // 19:00
    const spent = await todaySpent(env, day);
    const money = `\n\n💰 Бүгін жазылған шығыс: ${tenge(-spent)}\n` +
      "Жазылмағаны болса, қазір жаз: -2500 тамақ";
    await sendToOwner(env, (remaining === 0
      ? "🕘 Бүгін бәрі орындалды. /report жазып, демал."
      : `🕘 Кешкі тексеру. Бәрі толық істелді ме?\n\n${formatTasks(tasks)}\n\n` +
        `${remaining} тапсырма әлі ашық. Орындағаныңды /done арқылы белгіле, сосын /report жаз.`) + money);
  } else if (cron === "0 15 * * SUN") {  // Жексенбі 20:00 — апталық қорытынды
    let done = 0, total = 0;
    for (let back = 6; back >= 0; back--) {
      const [d, t] = await daySummary(env, kzDate(back));
      done += d; total += t;
    }
    const percent = total ? Math.round((done / total) * 100) : 0;
    const verdict = percent >= 80 ? "Жақсы апта. Осы қарқынды ұста. 💪"
      : percent >= 50 ? "Орташа. Келесі аптада 80%-дан төмен түспе."
      : "Нашар апта. Сылтау іздеме — ертеңнен бастап жоспарды толық орында.";
    await sendToOwner(env,
      "📊 АПТАЛЫҚ ҚОРЫТЫНДЫ\n\n" +
      `📋 Даму: ${progressBar(done, total)} (${percent}%)\n${verdict}\n\n` +
      (await weekReport(env, "💰 Қаржы")));
  } else if (cron === "0 16 * * *") {  // 21:00
    if (!(await hasReport(env, day))) {
      await sendToOwner(env, "⏰ Әлі есеп жоқ. /report жаз.\nҮндемей қалу — ең нашар жауап.");
    }
  }
}

// ---------- Кіріс нүктелері ----------

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response("Ashon Coach жұмыс істеп тұр ✅");
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
      return new Response("forbidden", { status: 403 });
    }
    const update = await request.json();
    const message = update.message;
    if (message && typeof message.text === "string" && /^[\/+-]/.test(message.text.trim())) {
      try {
        await handleCommand(env, message.chat.id, message.text);
      } catch (error) {
        console.error(error);
      }
    }
    return new Response("ok"); // Telegram-ға әрқашан 200 қайтарамыз
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runSchedule(env, controller.cron));
  },
};
