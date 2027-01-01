-- サイトの中身（1 行だけ。形は public/content.json と同じ JSON）。version は保存のたびに 1 つ増える
CREATE TABLE IF NOT EXISTS content (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL,
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

-- 保存した版の控え（新しい方から 300 件。管理画面の「履歴」から読み戻せる）
CREATE TABLE IF NOT EXISTS revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  at TEXT NOT NULL,
  by TEXT NOT NULL
);

-- 管理画面からアップロードした画像（公開側の /images/<key> で配る）
CREATE TABLE IF NOT EXISTS images (
  key TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  data BLOB NOT NULL,
  at TEXT NOT NULL,
  by TEXT NOT NULL
);

-- Works のカードの背景のループ動画。D1 の 1 行（2MB）に入らないので media_chunks に 1.8MB ずつ分けて持つ
CREATE TABLE IF NOT EXISTS media (
  key TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  chunks INTEGER NOT NULL,
  at TEXT NOT NULL,
  by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS media_chunks (
  key TEXT NOT NULL,
  idx INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (key, idx)
);

-- サイトの訪問・作品・配信リンクの件数（日本時間の日ごと）。個人や端末の情報は入れない
CREATE TABLE IF NOT EXISTS hits (
  day TEXT NOT NULL,
  event TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  campaign TEXT NOT NULL DEFAULT '',
  target TEXT NOT NULL DEFAULT '',
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event, source, content, campaign, target)
);
