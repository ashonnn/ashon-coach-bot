-- D1 дерекқорының кестелері (SQLite синтаксисі)
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    day     TEXT    NOT NULL,             -- '2026-12-02'
    text    TEXT    NOT NULL,
    status  TEXT    NOT NULL DEFAULT 'todo',  -- todo / done / moved
    carried INTEGER NOT NULL DEFAULT 0        -- 1 = бұрынғы күннен қарыз
);

-- Күннің тапсырмалары жасалды ма (екі рет жасалмауы үшін)
CREATE TABLE IF NOT EXISTS days (
    day TEXT PRIMARY KEY
);

-- Кіріс / шығыс жазбалары (Telegram арқылы: "-2500 тамақ", "+81000 айлық")
CREATE TABLE IF NOT EXISTS money (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    day        TEXT    NOT NULL,          -- '2026-12-02'
    amount     REAL    NOT NULL,          -- минус = шығыс, плюс = кіріс
    category   TEXT    NOT NULL,
    note       TEXT    NOT NULL DEFAULT '',
    source     TEXT    NOT NULL DEFAULT 'telegram'   -- telegram / import
);
CREATE INDEX IF NOT EXISTS money_day ON money(day);

CREATE TABLE IF NOT EXISTS reports (
    day  TEXT PRIMARY KEY,
    text TEXT NOT NULL
);
