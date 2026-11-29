-- GitHub repo stats (/admin/github). GitHub keeps only 14 days of traffic, so the worker snapshots
-- it here. Days are UTC dates as GitHub reports them. Derived data in its own tables (Rule 8).

-- Clones and page views per UTC day. The current day is partial and is overwritten each fetch.
CREATE TABLE github_traffic_daily (
  repo          VARCHAR(140) NOT NULL,
  day           DATE         NOT NULL,
  clones        INT UNSIGNED NOT NULL DEFAULT 0,
  clone_uniques INT UNSIGNED NOT NULL DEFAULT 0,
  views         INT UNSIGNED NOT NULL DEFAULT 0,
  view_uniques  INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at    DATETIME     NOT NULL,
  PRIMARY KEY (repo, day)
);

-- Repo-level counters, one row per UTC capture day (last fetch of the day wins).
CREATE TABLE github_repo_daily (
  repo        VARCHAR(140) NOT NULL,
  day         DATE         NOT NULL,
  stars       INT UNSIGNED NOT NULL DEFAULT 0,
  forks       INT UNSIGNED NOT NULL DEFAULT 0,
  watchers    INT UNSIGNED NOT NULL DEFAULT 0,
  open_issues INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at  DATETIME     NOT NULL,
  PRIMARY KEY (repo, day)
);

-- Cumulative download count of each release asset, snapshotted per UTC capture day.
CREATE TABLE github_release_asset_daily (
  repo       VARCHAR(140) NOT NULL,
  day        DATE         NOT NULL,
  tag        VARCHAR(100) NOT NULL,
  asset      VARCHAR(255) NOT NULL,
  downloads  INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME     NOT NULL,
  PRIMARY KEY (repo, day, asset)
);

-- GitHub's rolling 14-day referrer totals as of each UTC capture day.
CREATE TABLE github_referrer_daily (
  repo       VARCHAR(140) NOT NULL,
  day        DATE         NOT NULL,
  referrer   VARCHAR(255) NOT NULL,
  views      INT UNSIGNED NOT NULL DEFAULT 0,
  uniques    INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME     NOT NULL,
  PRIMARY KEY (repo, day, referrer)
);
