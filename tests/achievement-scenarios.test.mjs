// Run with node --import tsx tests/achievement-scenarios.test.mjs [ID ...].
// Each scenario builds fresh two-person messages. No user data or private docs required.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
const require = createRequire(import.meta.url)
const { SqliteWasmDatabaseAdapter } = require('../packages/web-runtime/src/sqlite/adapter.ts')
const { getPrivateAchievements } = require('../packages/core/src/query/achievements/index.ts')
const { catalog } = require('../apps/web-wasm/src/components/session/achievements/catalog.ts')
process.env.TZ = 'Asia/Taipei'
const sqlite = await sqlite3InitModule()
const db = new SqliteWasmDatabaseAdapter(sqlite, new sqlite.oo1.DB(':memory:', 'c'))
db.exec(
  "CREATE TABLE member(id INTEGER PRIMARY KEY,platform_id TEXT,account_name TEXT,group_nickname TEXT);INSERT INTO member VALUES(1,'a','A',NULL),(2,'b','B',NULL);CREATE TABLE message(id INTEGER PRIMARY KEY,ts INTEGER,sender_id INTEGER,type INTEGER,content TEXT,platform_message_id TEXT,reply_to_message_id TEXT);CREATE INDEX by_time ON message(ts,id);CREATE INDEX by_parent ON message(reply_to_message_id);CREATE UNIQUE INDEX by_source ON message(platform_message_id)"
)
const insert = db.prepare('INSERT INTO message VALUES(?,?,?,?,?,?,?)')
const D = 86400,
  H = 3600,
  base = Date.UTC(2024, 0, 1, -8) / 1000
const date = (year, month = 1, day = 1) => Date.UTC(year, month - 1, day, -8) / 1000 - base
const each = (n, f) => {
  for (let i = 0; i < n; i++) f(i)
}
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i))
const url = (i) => 'https://example.org/post/' + i
const song = (i) => 'https://open.spotify.com/track/' + String(i).padStart(22, '0')
const post = (i) => 'https://www.ptt.cc/bbs/Gossiping/M.' + i + '.A.html'
let serial = 0
function say(t, p = 0, body = 'x', parent) {
  const id = String(++serial)
  const kind = typeof body === 'number' ? body : parent ? 25 : 0
  insert.run(
    serial,
    base + t,
    p + 1,
    kind,
    typeof body === 'number' ? ({ 20: '[红包]', 21: '[转账]', 22: '[拍一拍]' }[body] ?? '') : body,
    id,
    parent ?? null
  )
  return id
}
const pair = (t, a = 'x', b = 'y', gap = 1) => {
  say(t, 0, a)
  say(t + gap, 1, b)
}
const seq = (n, f = (i) => i % 2, t = 0, body = () => 'hi') => each(n, (i) => say(t + i, f(i), body(i)))
const repeat = (n, s, t = 12 * H, step = 1, p = 0) =>
  each(n, (i) => say(t + i * step, p, typeof s === 'function' ? s(i) : s))
const days = (n, f) => each(n, (i) => f(i * D + 12 * H, i))
const definitions = []
function edge(id, limit, make, who = id.startsWith('P') ? 0 : -1, expected = (n) => n >= limit) {
  definitions.push({
    id,
    make,
    who,
    expected,
    values: [Math.max(0, limit - 2), limit - 1, limit, limit + 1].filter((v, i, a) => a.indexOf(v) === i),
  })
}
const exact = (id, n, f, p) => edge(id, n, f, p, (k) => k === n)
const once = (id, f, p) => edge(id, 1, f, p)
const words = (s) => s.split('|')
const kinds = (id, limit, items, at = 12 * H) => edge(id, limit, (n) => repeat(n, (i) => items[i % items.length], at))
const ratios = (id, total, quota, a, b, p = 0) => edge(id, quota, (n) => repeat(total, (i) => (i < n ? a : b)), p)
// Per-message counters, daily counters and replies
for (const [id, limit, s, step = 1, t = 12 * H] of [
  [25, 1000, '字'.repeat(1000)],
  [26, 1000, '短文'],
  [28, 1000, '好！'],
  [34, 100, '嗚嗚'],
  [36, 1000, '💖'],
  [37, 100, '謝謝'],
  [38, 100, '你真棒'],
  [39, 100, '🤔'],
  [40, 100, '笑死'],
  [48, 100, 4],
  [49, 100, song],
  [51, 50, 20],
  [52, 100, 81],
  [54, 100, '早安', D],
  [55, 100, '晚安', D],
  [56, 50, '吃飽沒', D],
  [57, 100, '早點睡'],
  [59, 30, 1, D],
  [75, 30, 'a\n'.repeat(7) + 'b'],
  [77, 100, (i) => String.fromCodePoint(0x1f400 + i)],
  [80, 12, (i) => 'https://t.me/news/' + (10 + i), 7 * D],
  [110, 100, 22],
  [111, 500, 'hi~'],
  [112, 500, 'hi...'],
  [115, 50, 21],
  [131, 100, '話'.repeat(1000)],
  [132, 100, '一二三四五六七八九十'],
  [137, 10, '從明天開始', D],
  [138, 30, '下次一定', H],
  [139, 10, '多喝水', D],
  [144, 100, '抱抱'],
  [152, 30, '奶茶微糖少冰'],
  [155, 50, '迷客夏', D],
  [156, 100, '珍珠奶茶'],
  [157, 30, '紅茶半糖少冰'],
  [158, 500, 'ㄉ'],
  [161, 100, '你484'],
  [162, 100, '可愛der'],
  [165, 100, '母湯'],
  [166, 30, '好ㄉ OK'],
  [167, 30, post],
  [168, 100, (i) => 'https://www.dcard.tw/f/chat/p/' + i],
  [170, 50, '卡位'],
  [172, 30, '大冰奶', 1, 5 * H],
  [173, 50, '雞排', D, 22 * H],
  [176, 501, '好啦'],
  [177, 101, '好啫'],
  [179, 30, '好㗎啦喎'],
  [184, 50, '等我 check'],
  [185, 5, 'follow up'],
  [188, 100, '凍檸茶'],
  [189, 30, '凍檸茶少甜'],
  [191, 20, '飲茶', D, 15 * H + 900],
  [193, 30, 'B2出口'],
  [194, 20, '過海去九龍'],
  [195, 50, '收工未', 7 * D, 17 * H],
  [198, 20, 'Can lah'],
  [200, 1000, 'go lah'],
  [201, 300, 'ok meh'],
  [202, 100, 'can lor'],
  [206, 50, '你好 hello makan'],
  [212, 50, 'jom makan', H],
  [214, 100, 'tapau'],
  [215, 300, 'walao'],
  [217, 30, 'chope'],
  [219, 30, 'kopi o kosong'],
  [220, 50, 'kopi siew dai'],
  [221, 100, 'teh', D],
  [225, 500, 'wkwk'],
  [226, 100, 'sana all'],
  [229, 30, 'đi cà phê', H],
  [237, 50, '收工喇', D, 18 * H],
  [240, 30, '好呀呀呀呀呀'],
])
  edge('P' + String(id).padStart(3, '0'), limit, (n) => repeat(n, s, t, step))
for (const [id, goal, s, other = '問', gap = 1] of [
  [11, 100, '好', '問', 3],
  [12, 1000, '好', '問', 10],
  [13, 500, '好', '問', 9],
  [29, 100, '好想去散步', '好想去散步'],
  [136, 50, '剛看到'],
  [164, 100, '真假'],
  [169, 100, '推'],
  [199, 100, 'can'],
  [213, 20, 'bojio', 1],
  [235, 30, '拍謝啦'],
  [236, 100, '蛤？'],
])
  edge('P' + String(id).padStart(3, '0'), goal, (n) =>
    each(n, (i) => {
      say(i * H, 1, other)
      say(i * H + gap, 0, s)
    })
  )
edge('P009', 30, (n) => days(n, (t) => pair(t)))
edge('P010', 71, (n) => each(100, (i) => say(i * H, Number(i >= n))))
for (const [id, k, gap] of [
  ['P014', 95, 1],
  ['P015', 90, 301],
])
  edge(id, k, (n) =>
    each(100, (i) => {
      say(i * H, 1)
      if (i < n) say(i * H + gap)
    })
  )
edge('P022', 50, (n) => each(n, (i) => repeat(4, '短', i * H, 10)))
edge('P033', 20, (n) => say(0, 0, '哈'.repeat(n)))
edge(
  'P042',
  100,
  (n) =>
    each(n, (i) =>
      seq(
        3,
        (j) => j % 2,
        i * H,
        () => 5
      )
    ),
  -1
)
edge('P063', 300, (n) => {
  repeat(1000, 1)
  repeat(n, url, 16 * H)
})
edge('P064', 30, (n) => each(n, (i) => say((i * 2 + 1) * D, 0, 'next', say(i * 2 * D, 1))))
edge('P066', 10, (n) => each(n, (i) => say(i + 7 * D, 0, 'next', say(i))))
edge('P067', 3, (n) => each(n, (i) => say(i + 50, 0, 'reply', say(i, 1, url(i)))))
edge('P068', 12, (n) => each(n, (i) => say(date(2024, i + 1), 0, '字'.repeat(501))))
edge('P070', 5, (n) =>
  seq(
    2 * n,
    () => 0,
    0,
    (i) => (i % 2 ? 1 : 'text')
  )
)
kinds('P082', 5, words('新年快樂|聖誕快樂|端午安康|元宵快樂|中秋快樂|情人節快樂'))
edge('P099', 3, (n) => each(n, (i) => say(i + 10 * H, 0, 'reply', say(i * H, 1))))
edge('P109', 100, (n) =>
  each(n, (i) => {
    repeat(5, 'a', 10 * i)
    say(10 * i + 6, 1)
  })
)
edge('P119', 10, (n) =>
  each(n, (i) => {
    pair(i * D, '在嗎', '好', 60)
    say(i * D + 3660)
  })
)
for (const [id, k, bodies] of [
  ['P121', 50, ['我喜歡紅蘋果', '我喜歡青蘋果']],
  ['P122', 50, ['好呀', '！']],
  ['P125', 5, ['那個', '怎麼說呢', '字'.repeat(50)]],
  ['P129', 10, ['在哪？', '找到了']],
  ['P150', 10, Array(3).fill('重要事項')],
])
  edge(id, k, (n) => each(n, (i) => bodies.forEach((b, j) => say(i * H + j * 10, 0, b))))
edge('P123', 10, (n) => {
  say(0, 1, '國語')
  say(2, 0, '在' + '我'.repeat(n - 1))
  say(12, 0, '再')
})
edge('P124', 8, (n) => repeat(n, (i) => '四個字呀'[i % 4]))
edge('P126', 50, (n) => {
  repeat(50, '哈哈', date(2023))
  repeat(n, '哈哈哈哈')
})
edge('P127', 3, (n) =>
  each(n, (i) => {
    insert.run(++serial, base + i, 1, 4, 'work_' + (i ? 'v' + i : 'final') + '.txt', String(serial), null)
  })
)
edge('P128', 10, (n) => {
  repeat(n, url, 0)
  repeat(n, url, 30 * D)
})
edge(
  'P133',
  7,
  (n) => say(date(2024, 1, n + 1), 0, '補祝新年快樂'),
  0,
  (n) => n <= 7
)
edge('P134', 30, (n) => {
  say(0)
  say(n * D, 1)
  say(n * D + 10)
})
edge('P140', 10, (n) => {
  repeat(n, '去洗澡', 12 * H, D)
  say(n * D)
})
ratios('P141', 500, 300, '文字。', '文字')
const nights = words(
  '晚安|早唞|gn|おやすみ|잘 자|chúc ngủ ngon|ฝันดี|selamat malam|bonne nuit|gute nacht|晚安啦|晚安呀|好夢|good night|goodnight|早點睡'
)
kinds('P142', 15, nights)
edge('P147', 30, (n) =>
  days(n, (t) => {
    for (const [at, gap] of [
      [t, 300],
      [t + 11 * H, 60],
    ]) {
      say(at, 1)
      say(at + gap)
    }
  })
)
ratios('P153', 20, 17, '奶茶全糖去冰', '奶茶半糖去冰')
ratios('P181', 500, 201, '中文 hello', '中文')
ratios('P204', 300, 91, 'hello lah', 'hello')
ratios('P228', 100, 80, 'HAHA', 'haha')
ratios('P242', 300, 90, 2, 'a')
edge('P197', 5, (n) => say(0, 0, 'can '.repeat(n)))
edge('P207', 3, (n) => repeat(n, (i) => ['你好', 'hello', 'おはよう', '謝謝'][i]))
for (const [id, k] of [
  ['P208', 5],
  ['P231', 8],
])
  edge(id, k, (n) =>
    each(n, (i) => {
      say(i * H, 1)
      say(i * H + 1, 0, nights[i])
    })
  )
edge('P211', 4, (n) => say(0, 0, ['你好', 'hello', 'makan', 'ありがとう', 'ขอบคุณ'].slice(0, n).join(' ')))
edge('P222', 100, (n) => {
  say(0, 1, 'สวัสดี')
  repeat(n, '555', 1)
})
edge('P223', 50, (n) => {
  repeat(50, 'haha', date(2023))
  say(0, 1, 'สวัสดี')
  repeat(n, '555', 1)
})
edge('P238', 50, (n) => {
  say(0)
  repeat(n, url, 120, 120)
  say((n + 1) * 120)
})
edge('P241', 30, (n) => days(n, (t) => pair(t - 7 * H, 1)))
kinds(
  'P154',
  20,
  '奶茶 紅茶 綠茶 青茶 冬瓜茶 鐵觀音 烏龍茶 水果茶 奶綠 鮮奶茶 多多綠 蜂蜜綠茶 檸檬茶 檸檬綠 冬瓜檸檬 百香綠 四季春 阿華田 仙草奶凍 拿鐵 美式咖啡'.split(
    ' '
  )
)
kinds(
  'P159',
  37,
  list(37, (i) => String.fromCharCode(0x3105 + i))
)
kinds(
  'P160',
  20,
  '94狂 森77 母湯 可愛der 真ㄉ 豪ㄘ 偶素 醬子 神馬 口以 好ㄛ 豪喔 蝦米 甘蝦 拍謝 水喔 ㄏㄏ ㄎㄎ ㄅㄅ 對ㄅ 安捏'.split(
    ' '
  )
)
kinds('P163', 8, '好喔 好ㄛ 豪喔 豪ㄛ 好哦 好噢 豪哦 豪噢 好呀'.split(' '))
kinds(
  'P171',
  15,
  '蛋餅 蘿蔔糕 飯糰 漢堡 燒餅 油條 饅頭 吐司 三明治 厚片 豆漿 米漿 奶茶 荷包蛋 貝果 粥'.split(' '),
  6 * H
)
kinds(
  'P174',
  30,
  '市政府 中山 西門 忠孝復興 忠孝敦化 淡水 紅樹林 北投 芝山 士林 劍潭 圓山 民權西路 雙連 台大醫院 中正紀念堂 東門 大安森林公園 大安 信義安和 象山 松山 南京三民 台北小巨蛋 松江南京 北門 小南門 古亭 台電大樓 公館 萬隆'
    .split(' ')
    .map((s) => '捷運' + s + '站')
)
const tails = [...'啦喇呀啊吖喎囉啫啩㗎嘎哩咩呢嘛嘅噃吓嘞咯喔']
for (const [id, n] of [
  ['P175', 20],
  ['P180', 8],
])
  kinds(
    id,
    n,
    tails.map((x) => '好' + x)
  )
kinds(
  'P178',
  30,
  list(31, (i) => '好' + tails[i % 16] + tails[16 + Math.floor(i / 16)])
)
const hk = words(
  'nei hou|m goi|dor je|ho ah|ho la|dim gai|dim suen|dim ar|hai ar|m hai|m dak|m zi|m ming|m sai|mo man tai|mo ye|sik jor mei|fan gung|fong gung|ho leng|ho chi|ho gui|ho ho siu|zou san|zou tau|zou mat|hai bin|dai yat|ga yau|hai lor|siu sei'
)
kinds('P183', 30, hk)
edge('P186', 10, (n) =>
  each(n, (i) => {
    say(2 * i, 0, hk[i])
    say(2 * i + 1, 0, '你好 唔該 多謝 好呀 好啦 點解 點算 點呀 係呀 唔係 唔得'.split(' ')[i])
  })
)
kinds(
  'P187',
  20,
  '菠蘿油 西多士 餐蛋麵 公仔麵 魚蛋粉 蛋撻 叉燒飯 燒味飯 乾炒牛河 通粉 滑蛋牛肉飯 焗豬扒飯 奶醬多 腿蛋治 公司三文治 咖喱飯 雲吞麵 沙嗲牛麵 鴛鴦 奶茶 檸水'.split(
    ' '
  )
)
kinds('P190', 10, '少甜 走甜 走冰 少冰 多冰 飛冰 走奶 加底 走青 走蔥 走辣'.split(' '))
kinds(
  'P192',
  20,
  '中環 金鐘 灣仔 銅鑼灣 天后 炮台山 北角 鰂魚涌 太古 西灣河 筲箕灣 杏花邨 柴灣 堅尼地城 香港大學 西營盤 上環 尖沙咀 佐敦 油麻地 旺角'
    .split(' ')
    .map((s) => s + '站A出口')
)
kinds('P196', 10, words('can|can lah|can or not|can anot|can meh|can lor|can ah|can leh|can liao|can can|can one'))
for (const [id, n] of [
  ['P203', 7],
  ['P205', 6],
])
  kinds(
    id,
    n,
    'lah leh lor meh mah hor ah'.split(' ').map((x) => 'yes ' + x)
  )
kinds('P209', 5, words('thanks|謝謝|ありがとう|감사합니다|merci|gracias'))
kinds(
  'P218',
  10,
  words('o|c|kosong|siew dai|gah dai|peng|kau|po|o kosong|c peng|c kau').map((x) => 'kopi ' + x)
)
edge('P224', 10, (n) => {
  say(0, 1, 'สวัสดี')
  repeat(n, (i) => '5'.repeat([3, 4, 5, 6, 10][Math.floor((i % 10) / 2)]) + (i % 2 ? '+' : ''), 1)
})
kinds('P227', 5, words('sana all|sana ol|na ol|sana oll|sana al|sanaol'))
const vietnamese = words(
  'xin chào|cảm ơn bạn|chúc ngủ ngon|chào buổi sáng|tạm biệt|hẹn gặp lại|không có gì|đi ăn không|bạn khỏe không|mình khỏe|xin lỗi|không sao đâu|chúc mừng sinh nhật|chúc mừng năm mới|đi làm chưa|ăn cơm chưa|về nhà chưa|anh yêu em|em yêu anh|ngủ ngon nhé|ngon quá'
)
edge('P230', 20, (n) =>
  each(n, (i) => {
    const s = vietnamese[i]
    say(i * 2, 0, s)
    say(i * 2 + 1, 0, s.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd'))
  })
)
// Joint calendar, sessions and reference trees
const both = (t) => pair(t)
const long = (n) => '文'.repeat(n)
const years = (n, f) => each(n, (i) => f(2024 - i))
const months = (n, f) => each(n, (i) => f(date(2024, i + 1), i))
edge('C045', 31, (n) => seq(n))
edge('C046', 12, (n) => each(n, (i) => pair(i * H)))
edge('C049', 10, (n) => days(n, (t) => pair(t - 9 * H)))
edge('C052', 24, (n) => each(n, (i) => pair(i * H)))
edge('C056', 1, (n) => {
  pair(-600)
  pair(600 - n - 1)
})
edge('C066', 4, (n) => each(n, (i) => days(5, (t) => pair(t + i * 7 * D))))
exact('C069', 4, (n) => each(n, (i) => pair(date(2024, 1 + (i % 4) * 3, 1 + i), long(100), long(100))))
edge('C070', 3, (n) => years(n, (y) => pair(date(y, 6))))
edge('C071', 5, (n) => each(n, (i) => seq(50, undefined, i * 31 * D)))
edge('C074', 30, (n) => days(n, (t) => pair(t, long(100), long(100))))
edge('C075', 7, (n) => days(n, (t) => pair(t, 'x', 'y', 600)))
edge('C076', 7, (n) => days(n, (t) => pair(t, 'x', 'y', 6 * H)))
edge('C093', 4, (n) => {
  const r = say(-D)
  each(n, (i) => say(date(2024, i * 3 + 1), i % 2, 'z', r))
})
edge('C094', 3, (n) => {
  const r = say(0)
  each(n, (i) => say(50 + i, i % 2, 'z', say(1 + i, 1, 'r', r)))
})
edge('C095', 30, (n) => {
  seq(200)
  seq(200, undefined, date(2024, 4), (i) => (i < 2 * n ? 2 : 'x'))
})
edge('C112', 551, (n) => {
  seq(n, undefined, 5 * D)
  seq(1000 - n)
})
edge('C117', 500, (n) => pair(0, '哈'.repeat(n - 1) + long(10000 - n), '哈'))
exact('C121', 10, (n) => {
  pair(date(2024 - n))
  pair(0)
})
exact('C122', 1000, (n) => {
  const t = date(2022)
  pair(t)
  pair(t + (n - 1) * D + 5 * H)
})
edge('C126', 12, (n) => {
  say(date(2018))
  each(5, (i) => pair(date(2019 + i)))
  seq(n)
})
edge('C127', 100, (n) => days(n, both))
edge('C129', 3, (n) => years(n, (y) => pair(date(y, 6))))
edge('C130', 3, (n) => years(n, (y) => days(5, (t) => pair(date(y, 6) + t))))
edge('C131', 3, (n) => {
  pair(date(2020, 1))
  years(n, (y) => pair(date(y, 6)))
})
edge('C133', 2, (n) => {
  pair(date(2017))
  pair(date(2019))
  pair(0)
  each(n, (i) => pair((i + 1) * 2000))
})
edge('C134', 10, (n) => {
  pair(date(2013))
  each(n - 1, (i) => pair(i * H))
})
edge('C136', 5, (n) =>
  days(n, (t) => {
    repeat(20, 'x', t - 12 * H)
    say(t - 5 * H, 1)
  })
)
const moons = [
  [1, 25],
  [2, 24],
  [3, 24],
  [4, 23],
  [5, 22],
  [6, 20],
  [7, 20],
  [8, 18],
  [9, 17],
  [10, 17],
  [11, 15],
  [12, 15],
  [13, 14],
]
edge('C141', 12, (n) => each(n, (i) => pair(date(2024, ...moons[i]) + 18 * H)))
edge('C144', 12, (n) => years(n, (y) => pair(date(y, 6))))
edge('C145', 14, (n) => days(n, (t) => seq(30, undefined, t)))
edge('C148', 50, (n) => each(n, (i) => pair(i * 2, post(i), post(i + 100))))
edge('C149', 20, (n) => seq(n, undefined, 0, (i) => post(i).replace('Gossiping', 'Board' + i)))
edge('C150', 5, (n) => days(n, (t) => pair(t + 6 * H, '颱風', '停課')))
edge('C151', 21, (n) => seq(n, undefined, 18 * H, () => '颱風假'))
edge('C152', 10, (n) => each(n, (i) => pair(i * H, '全家 萊爾富', '小七')))
for (const [id, a, b] of [
  ['C153', '菠蘿油', '奶茶'],
  ['C155', '打風', '返工'],
  ['C158', '謝謝 hello', '唔該 makan'],
  ['C162', 'kaya toast 半熟蛋', 'kopi'],
])
  once(id, (n) => pair(0, a, n ? b : 'x'))
const areas =
  '中西區 灣仔區 東區 南區 油尖旺區 深水埗區 九龍城區 黃大仙區 觀塘區 葵青區 荃灣區 屯門區 元朗區 北區 大埔區 沙田區 西貢區 離島區'.split(
    ' '
  )
edge('C154', 18, (n) => seq(n, undefined, 0, (i) => '海景餐廳（' + areas[i % 18] + '）'))
edge('C156', 20, (n) => seq(n, undefined, 0, () => 'https://www.hko.gov.hk/'))
edge('C157', 20, (n) => days(n, (t) => pair(t + 6 * H, 'ot', '加班')))
edge('C160', 30, (n) => days(n, (t) => pair(t + 9 * H, 'yum cha', '飲茶')))
edge('C161', 30, (n) => each(n, (i) => pair(i * H, 'mamak', 'teh tarik')))
edge('C167', 30, (n) =>
  days(n, (t) => seq(10, undefined, t, (i) => (i < 7 ? 'https://x.com/test/status/1234567890' : 'x')))
)
exact('C168', 11, (n) =>
  pair(date(2024, 11, n), 'https://shopee.tw/test-i.123.456', 'https://shopee.tw/test-i.123.457')
)
edge(
  'C169',
  3,
  (n) => {
    say(date(2024, 9, 14), 0, '烤肉')
    say(date(2024, 9, 17 + n), 1, '烤肉')
  },
  -1,
  (n) => n <= 3
)
edge(
  'C170',
  15,
  (n) => {
    say(date(2024, 2, 10), 0, '撈生')
    say(date(2024, 2, 9 + n), 1, 'lo hei')
  },
  -1,
  (n) => n <= 15
)
once('C170', (n) => pair(date(2024, 2, 10), '撈魚生', n ? '撈生' : '撈起'))
// Annual comparisons and distributions
edge(
  'I004',
  30,
  (n) =>
    each(101, (i) => {
      say(i * 100, 1)
      say(i * 100 + n)
    }),
  0,
  (n) => n <= 30
)
edge(
  'I006',
  100,
  (n) => {
    repeat(n, 'x', 5 * H)
    say(6 * H, 1)
  },
  0
)
edge(
  'I011',
  5,
  (n) => {
    repeat(n, long(501))
    say(0, 1, long(500))
  },
  0
)
edge(
  'I017',
  1000,
  (n) => {
    repeat(5, long(n))
    say(0, 1)
  },
  0
)
edge(
  'I018',
  50,
  (n) => {
    repeat(n, (i) => String.fromCodePoint(0x1f600 + i))
    say(0, 1)
  },
  0
)
edge(
  'I019',
  30,
  (n) => {
    repeat(n, song)
    say(0, 1)
  },
  0
)
for (const [id, a] of [
  ['I021', '到家了'],
  ['I022', '早安'],
  ['I028', 'jio makan'],
])
  edge(id, 30, (n) => days(n, (t) => pair(t - 5 * H, a)), 0)
edge('X097', 5, (n) => days(n, (t, i) => seq([3, 4, 5, 4, 3, 2][i], undefined, t)))
edge('X098', 4, (n) => days(n, (t, i) => seq(10 * 2 ** i, undefined, t)))
edge('X099', 802, (n) => days(100, (t, i) => seq(i ? 2 : n, undefined, t)))
edge('X100', 10, (n) => each(n, (i) => pair((7 * i + 2) * D)))
edge('Y001', 366, (n) => days(n, both))
edge('Y002', 30, (n) => each(n, (i) => pair(i * 8 * H, '一起去旅行', '一起去旅行', 1)))
edge('Y003', 60, (n) => days(n, (t) => pair(t - 12 * H)))
edge('Y004', 100, (n) => each(n, (i) => seq(3, undefined, i * H, () => 5)))
edge('Y007', 30, (n) => {
  pair(-100 * D)
  days(n, both)
})
edge('Y010', 30, (n) => each(n, (i) => pair((7 * i + 5) * D)))
edge('Y013', 80, (n) => days(100, (t, i) => seq(i < n ? 10 : 11, undefined, t)))
edge('Y014', 30, (n) => each(n, (i) => pair(7 * i * D)))
edge('Y015', 5, (n) => each(20, (i) => pair(i * 2, song(i), song(i < n ? i : i + 20))))
edge('Y017', 5, (n) =>
  months(5 + n, (t, i) =>
    each(10, (j) => {
      say(t + j * H, i < 5 ? 0 : 1)
      say(t + j * H + 1, i < 5 ? 1 : 0)
    })
  )
)
edge('Y018', 3, (n) =>
  years(n, (y) => {
    const r = say(date(y - 1))
    each(2, (p) => {
      const t = (2024 - y) * D + p * H
      say(t, p, 'z', r)
      say(t + 1, 1 - p)
    })
  })
)
edge('Y022', 6, (n) => {
  const r = say(-D)
  months(n, (t, i) => say(t, i % 2, 'z', r))
})
edge('Y023', 16, (n) =>
  each(20, (i) => {
    pair((7 * i + (i < n ? 5 : 0)) * D)
    pair(date(2024, 7) + (7 * i + (i < n ? 0 : 5)) * D)
  })
)
edge('Y025', 801, (n) => {
  seq(n)
  seq(1000 - n, undefined, D)
})
edge('Y040', 100, (n) => seq(n, undefined, 0, () => '下次去看海'))
for (const k of [617, 619])
  edge(
    'Y041',
    k,
    (n) => seq(1000, (i) => (i < n ? 0 : 1)),
    -1,
    (n) => n >= 617 && n <= 619
  )
// Hidden exact matches and sequences
for (const [id, k] of [
  ['H001', 520],
  ['H002', 1314],
  ['H003', 666],
])
  exact(id, k, (n) => seq(n))
for (const [id, t] of [
  ['H004', 16 * H + 44 * 60 + 44],
  ['H005', 0],
  ['H079', 3 * H + 14 * 60 + 15],
  ['H080', H + 23 * 60 + 45],
  ['H083', D - 1],
])
  exact(id, D + t, (n) => say(n), 0)
edge(
  'H009',
  50,
  (n) => {
    pair(0, '最後一句')
    repeat(n, 'x', 2)
  },
  0
)
edge(
  'H010',
  3601,
  (n) => {
    pair(0, '睡了')
    say(1200)
    say(2400)
    say(n)
  },
  0
)
edge('H011', 100, (n) => {
  say(0, 0, '不聊了')
  seq(n, undefined, 1)
})
for (const [id, k, a] of [
  ['H012', D, '等我一下'],
  ['H013', 7 * D, '馬上回來'],
])
  edge(
    id,
    k + 1,
    (n) => {
      pair(0, a)
      say(n)
    },
    0
  )
edge('H015', 366, (n) => {
  pair(date(2022))
  pair(date(2022) + n * D)
})
edge('H020', 1000, (n) => seq(n))
edge('H021', 501, (n) => repeat(n, 'x', 0), 0)
for (const [id, k, a] of [
  ['H022', 20, 1],
  ['H023', 20, 2],
  ['H024', 101, 1],
  ['H040', 10, '😀'],
])
  edge(id, k, (n) => seq(n, undefined, 0, () => a))
edge('H025', 20, (n) => each(n, (i) => pair(i * 210, '文', '兩字')), 0)
edge('H026', 8, (n) => each(n, (i) => pair((22 + i) * H)))
edge('H027', 24, (n) => each(n, (i) => pair(i * H)))
edge(
  'H031',
  60,
  (n) => {
    say(-n)
    say(59)
  },
  0,
  (n) => n <= 60
)
exact('H032', 1, (n) => pair(n - 1, 'a', 'b', 0))
exact(
  'H033',
  1272,
  (n) => {
    say(741 * 60)
    say(n * 60)
  },
  0
)
exact('H034', 2, (n) => {
  say(0, 0, '3')
  say(1, 1, '2')
  say(n, 0, '1')
})
exact('H037', 1000, (n) => say(n * D, 1, 'z', say(0)))
exact('H039', 365, (n) => {
  const a = say(-n * D),
    b = say(-n * D + 1, 1)
  say(0, 1, 'z', a)
  say(1, 0, 'z', b)
})
edge('H043', 3, (n) => each(n, (i) => pair(i * H, 'x', 'y', 0)))
edge(
  'H051',
  10,
  (n) => {
    pair(-8 * D)
    pair(0, 22, '回來了', n)
  },
  -1,
  (n) => n <= 10
)
const chain = (root, n, t = 1, p = 1) => {
  let r = root
  each(n, (i) => {
    r = say(t + i, (p + i) % 2, 'z', r)
  })
  return r
}
edge('H053', 5, (n) => {
  const r = say(0)
  chain(r, n)
  say(20, (n + 1) % 2, 'z', r)
})
edge(
  'H054',
  59,
  (n) => {
    const a = say(-D),
      b = say(-D + 1, 1)
    say(0, 1, 'z', a)
    say(n, 0, 'z', b)
  },
  -1,
  (n) => n <= 59
)
const phrase = '周末我們一起坐船去看夕陽吧'
edge('H056', 90, (n) => {
  const r = say(-n * D, 0, phrase)
  say(0, 1, phrase)
  say(1, 0, 'z', r)
})
exact('H060', 2, (n) => pair(4, 'x', 'y', n - 2))
edge('H061', 101, (n) => seq(n, undefined, 3 * H))
edge('H062', 500, (n) => seq(n + 1))
edge(
  'H065',
  3,
  (n) =>
    each(n, (i) => {
      say(i * 2, 1)
      say(i * 2 + 1, 0, '哈'.repeat([3, 2, 1, 2][i]))
    }),
  0
)
edge('H066', 3, (n) => repeat(n, (i) => '？'.repeat(i + 1)), 0)
edge('H067', 20, (n) => say(0, 0, '文' + '!'.repeat(n)), 0)
edge('H070', 365, (n) => {
  say(-n * D, 0, '2024 年')
  say(0, 1, '2024 年')
})
once('H071', (n) => pair(0, '在嗎？', n ? '不在' : '不在家'))
edge('H074', 1000, (n) => pair(0, long(n), '嗯'))
edge('H075', 30, (n) => each(n, (i) => pair(i * H, 'x', '？？？')))
edge('H076', 15, (n) => say(0, 0, '啊'.repeat(n)), 0)
edge('H077', 120, (n) => say(0, 0, long(n)), 0)
edge('H078', 365, (n) => {
  say(date(2020, 6), 0, phrase)
  say(date(2020, 6) + n * D, 1, phrase)
})
edge('H084', 50, (n) => days(3, (t, i) => seq(2 + i * n, undefined, t)))
once('H086', (n) => pair(0, '南部粽子', n ? '北部' : '粽子'))
edge('H087', 3, (n) => each(n, (i) => pair(i * 2, 'OTW')), 0)
edge(
  'H088',
  20,
  (n) => {
    say(0, 1, 'สวัสดี')
    say(1, 0, '5'.repeat(n))
  },
  0
)
edge('H089', 20, (n) => say(0, 0, 'wk'.repeat(n)), 0)
edge('H090', 3, (n) => say(0, 0, ['haha', 'Haha', 'HAha', 'hAha'].slice(0, n).join(' ')), 0)
edge('H091', 10, (n) => say(0, 0, 'X' + 'D'.repeat(n)), 0)
// Matching phrases, turn-taking, and media
const exchange = (id, k, a, b, step = H, t = 0, gap = 1) =>
  edge(id, k, (n) => each(n, (i) => pair(t + i * step, a, b, gap)))
for (const [id, k] of [
  ['M001', 10],
  ['M002', 3],
  ['M009', 10],
])
  edge(
    id,
    k,
    (n) => pair(0, '要去看電影嗎？', '要去看電影嗎？', n),
    -1,
    (n) => n <= k
  )
exchange('M003', 30, phrase, phrase)
once('M007', (n) => pair(0, song(0), song(n ? 0 : 1), H))
edge(
  'M008',
  2,
  (n) => {
    say(-2 * D)
    pair(0, 'x', 'y', n)
  },
  -1,
  (n) => n > 0 && n <= 2
)
for (const [id, k, body] of [
  ['M010', 30],
  ['M011', 100],
  ['M012', 10001],
  ['M015', 21],
  ['M016', 21, 5],
  ['M017', 21, 2],
  ['M050', 6, '怎麼了？'],
  ['M070', 4, 22],
  ['M132', 5, '食咩好'],
  ['M137', 10, 'ok lah'],
  ['M142', 5, 'wkwk'],
]) {
  edge(id, k, (n) => seq(n, undefined, 0, () => body ?? 'hi'))
}
edge('M038', 500, (n) => pair(0, long(n), long(n)))
edge('M013', 1000, (n) => {
  seq(2 * n - 1, (i) => i % 2)
})
exchange('M019', 100, '哈哈哈', '哈哈哈')
exchange('M020', 30, '早安', '早安', D, 7 * H)
exchange('M021', 30, '晚安', '晚安', D, 22 * H)
once('M022', (n) => {
  pair(7 * H, '早安', '早安')
  pair(22 * H, '晚安', n ? '晚安' : 'x')
})
edge('M023', 3601, (n) => {
  pair(21 * H, '晚安', '晚安')
  for (const i of [1200, 2400, n]) pair(21 * H + i)
})
edge('M024', 101, (n) => {
  say(0, 0, '拜拜')
  seq(n, undefined, 1)
})
edge('M025', 6, (n) => each(n * 4 + 1, (i) => pair(i * 900)))
edge('M029', 101, (n) => {
  pair(date(2023))
  seq(n)
})
const halves = (shared, size) =>
  each(size, (i) => {
    const a = 'coffee' + (i % 20),
      b = 'winter' + (i % 20)
    pair(2 * i, a + '😀😀😀😀', b)
    pair(date(2024, 7) + 2 * i, a, i % 20 < shared ? a : b)
  })
edge('M031', 5, (n) => halves(n, 1000))
edge('M036', 1000, (n) => halves(10, n))
exchange('M032', 20, phrase, phrase)
edge('M034', 20, (n) =>
  each(n, (i) => {
    pair(i * 2, '哈哈哈', 'wkwk')
    pair(date(2024, 4) + 2 * i, '哈哈哈', '哈哈哈')
  })
)
edge('M037', 5, (n) => days(n + 1, (t, i) => say(t, i % 2, long(100))))
edge('M042', 7, (n) =>
  days(n, (t) => {
    pair(t - 5 * H, '早安', '早安')
    say(t + 9 * H, 1, '晚安')
    say(t + 9 * H + 1, 0, '晚安')
  })
)
edge('M045', 3, (n) => each(n, (i) => pair(21 * H + 2 * i, song(i), song(i + 10))))
once('M046', (n) => say(D, 1, song(n ? 0 : 1), say(0, 0, song(0))))
edge('M047', 3, (n) => {
  const a = say(0, 0, url(0)),
    b = say(1, 1, url(10))
  each(n - 1, (i) => pair(2 * i + 2, url(i + 1), url(i + 11)))
  say(30, 0, 'z', b)
  say(31, 1, 'z', a)
})
edge('M049', 5, (n) => seq(n, undefined, 0, (i) => '春夏秋冬山河海'.slice(i, i + 2)))
edge('M051', 10, (n) => seq(n, undefined, 0, (i) => '我喜歡' + String.fromCharCode(65 + i)))
edge('M052', 3, (n) => {
  const e = Array.from('😀😃😄😁').slice(0, n)
  pair(0, e.join(''), e.reverse().join(''))
})
edge('M053', 20, (n) => {
  each(20, (i) => pair(date(2022) + 2 * i, 'coffee', 'winter'))
  each(n, (i) => pair(date(2022, 4) + 2 * i, 'winter', 'coffee'))
})
once('M054', (n) => {
  say(0, 0, '月亮')
  say(1, 0, 1)
  say(2, 1, n ? '月亮' : '晚霞')
  say(3, 1, 1)
})
edge('M071', 3, (n) => {
  const roots = [say(0), say(1, 1)]
  each(n, (i) =>
    each(2, (p) => {
      roots[p] = say(2 + i * 2 + p, (1 + i + p) % 2, 'z', roots[p])
    })
  )
})
edge('M072', 8, (n) => chain(say(0), n))
edge('M073', 35, (n) =>
  each(2, (p) =>
    each(50, (i) => {
      const t = date(2024, p * 3 + 1) + i * H
      const a = i < n ? p : 1 - p
      say(t, a)
      say(t + 1, 1 - a)
    })
  )
)
edge('M074', 100, (n) =>
  each(n, (i) => {
    pair(i * 2, long(10), long(5))
    pair(date(2024, 4) + i * 2, long(5), long(10))
  })
)
edge('M076', 3, (n) =>
  each(n, (i) => {
    const a = '我們週末',
      b = '去看海' + i
    each(5, (j) => pair(j * D + i * H, a + b))
    pair(6 * D + i * H, a, b)
  })
)
edge('M085', 5, (n) =>
  days(n, (t) => seq(3, undefined, t, (i) => ['今天想吃什麼', '我們一起去喝茶', '那就約在樓下'][i]))
)
edge('M087', 5, (n) => seq(n, undefined, 0, (i) => '哈'.repeat(2 + i)))
edge('M088', 4, (n) => seq(n + 1, undefined, 0, (i) => (i ? '然後呢' : 'x')))
edge('M090', 10, (n) => seq(n, undefined, 0, (i) => (i % 2 ? 5 : 'word')))
exchange('M091', 10, long(50), '嗯', 2)
exchange('M092', 20, long(20), '嗯', 2)
edge('M093', 100, (n) =>
  each(n, (i) => {
    pair(i * 2, '😀', '😎')
    pair(date(2023) + i * 2, '😎', '😀')
  })
)
edge('M096', 300, (n) => {
  repeat(n, '字')
  repeat(100, '一二三', H, 1, 1)
})
edge('M097', 100, (n) => {
  seq(500, (i) => (i < 375 ? 0 : 1))
  repeat(n, 1, H, 1, 1)
})
edge('M098', 6, (n) => seq(n, undefined, 0, (i) => long(i + 2)))
edge('M100', 50, (n) => each(200, (i) => pair(i * H, i < n ? '早安' : '去看海')))
edge('M101', 16, (n) => each(20, (i) => pair(i * H, phrase, i < n ? '我們明天再去' : '我今天有空')))
exchange('M102', 100, '晚安', '晚安', D, 21 * H)
edge('M103', 100, (n) => {
  seq(100, undefined, 0, () => phrase)
  days(n, (t) => pair(t + D))
})
edge('M106', 300, (n) => pair(0, long(n), long(n)))
exchange('M110', 20, '改天吃飯', '得閒飲茶')
edge('M111', 200, (n) => seq(n, undefined, 0, () => '吃什麼'))
edge('M112', 300, (n) => pair(0, '去哪裡？', long(n)))
exchange('M113', 50, 5, long(20))
edge(
  'M115',
  3,
  (n) => {
    say(date(2023), 0, '明年今天')
    pair(n * D)
  },
  -1,
  (n) => n <= 3
)
edge('M116', 4, (n) => seq(n, undefined, 0, (i) => '？'.repeat(i + 1)))
edge('M117', 3600, (n) => each(20, (i) => say(n * i, i % 2)))
edge('M118', 100, (n) => {
  pair(-1800)
  pair(-900)
  seq(n)
  pair(1800)
})
once('M119', (n) => pair(0, '奶茶半糖去冰', n ? '紅茶全糖少冰' : '紅茶全糖'))
exchange('M120', 20, '奶茶無糖去冰', '紅茶全糖去冰', 2)
exchange('M121', 3, '奶茶半糖去冰', '奶茶半糖去冰', D)
for (const [id, k, a, b] of [
  ['M122', 5, 'ㄉ', 'ㄏ'],
  ['M130', 5, 'nei hou', 'm goi'],
  ['M131', 10, '明天見', 'hello'],
  ['M135', 4, 'can', 'cannot'],
  ['M138', 10, 'hello', 'jom makan'],
])
  edge(id, k, (n) => seq(n, undefined, 0, (i) => (i % 2 ? a : b)))
exchange('M123', 100, 'ㄉ', 'ㄉ', 2)
exchange('M124', 20, '求圖', 1, H, 0, 60)
edge('M125', 30, (n) => each(n, (i) => say(i * 2 + 1, 1, '真的？', say(i * 2, 0, post(i)))))
edge('M126', 30, (n) => pair(0, post(1), post(1), n * D))
edge(
  'M127',
  1,
  (n) => {
    say(date(2024, 1, 24), 0, '對發票')
    say(date(2024, 1, 25 + n), 1, '發票對獎')
  },
  -1,
  (n) => n <= 1
)
exchange('M128', 50, '一齊去啦', '一齊去呀')
exchange('M133', 100, '早唞', '早唞', D, 22 * H)
exchange('M134', 30, 'can or not', 'can', H, 0, 10)
exchange('M139', 20, 'belanja', '請客')
exchange('M140', 20, 'kopi', 'teh', 2)
edge('M141', 5, (n) => {
  say(0, 1, 'สวัสดี')
  seq(n, undefined, 1, (i) => '5'.repeat(i + 3))
})
exchange('M143', 50, '哈哈哈', 'wkwk')
exchange('M144', 100, 'HAHA', 'haha', 2)
exchange('M145', 20, 'cà phê', 'trà sữa', 2)
exchange('M146', 100, '哈哈哈', 'wkwk')
exchange('M147', 30, '晚安', 'good night', D, 22 * H)
edge('M148', 10, (n) =>
  each(20, (i) => {
    pair(2 * i, '晚安', 'good night')
    pair(date(2024, 7) + i * 2, i < n ? 'good night' : '晚安', i < n ? '晚安' : 'good night')
  })
)
exchange('M149', 20, '吃什麼', '隨便', D, 12 * H, 300)
exchange('M150', 10, '早安', '晚安', H, 0, 600)
exchange('M151', 30, '到咗未', '到咗喇')
exchange('M152', 10, '宵夜', '好餓', D, 22 * H, 180)
exchange('M153', 200, '這個', '这个', 2)
exchange('M154', 200, '哈哈哈', 'wkwk', 2)
for (const [id, k, text] of [
  ['P135', 20, '好無聊'],
  ['P234', 100, '欸去哪'],
]) {
  edge(id, k, (n) => each(n, (i) => pair(i * H, text)))
  edge(
    id,
    k,
    (n) =>
      each(n, (i) => {
        say(i * H, 1, text)
        say(i * H + 1)
      }),
    1
  )
}
// Counterexamples with a second condition deliberately missing
edge('M029', 1, (n) => {
  pair(date(2023, 7))
  seq(101, undefined, n * D)
})
once('M042', (n) =>
  days(7, (t, i) => {
    const p = n || i !== 3 ? 1 : 0
    say(t - 5 * H, p, '早安')
    say(t + 9 * H, 1 - p, '晚安')
  })
)
once('H056', (n) => {
  const r = say(-91 * D, n ? 0 : 1, phrase)
  say(0, 1, phrase)
  say(1, 0, 'z', r)
})
once('M112', (n) => pair(0, n ? '去哪裡？？' : '？？？', long(300)))
once('P029', (n) =>
  each(100, (i) => {
    const a = n ? phrase : url(i)
    say(2 * i, 1, a)
    say(2 * i + 1, 0, a)
  })
)
once('P029', (n) =>
  each(100, (i) => {
    const r = say(2 * i, 1, phrase)
    say(2 * i + 1, 0, phrase, n ? undefined : r)
  })
)
once('C170', (n) => pair(date(2024, 2, 10), '撈魚生', n ? 'lo hei' : 'hello height'))
once('H077', (n) => say(0, 0, n ? long(120) : '```' + long(120) + '```'), 0)
once(
  'H088',
  (n) => {
    say(0, 1, n ? 'สวัสดี' : 'hi')
    say(1, 0, '5'.repeat(20))
  },
  0
)
once('M138', (n) => seq(10, undefined, 0, (i) => (i % 2 ? 'hello' : n ? 'jom makan' : 'makan')))
once('P154', (n) =>
  repeat(
    19,
    (i) =>
      '珍珠奶茶 紅茶 綠茶 青茶 冬瓜茶 鐵觀音 烏龍茶 水果茶 奶綠 多多綠 檸檬茶 檸檬綠 冬瓜檸檬 百香綠 四季春 阿華田 仙草奶凍 拿鐵 美式咖啡'.split(
        ' '
      )[i] + (i === 0 && n ? ' 奶茶' : '')
  )
)
once('P174', (n) =>
  repeat(
    29,
    (i) =>
      '捷運' +
      '市政府 中山 西門 忠孝復興 忠孝敦化 淡水 紅樹林 北投 芝山 士林 劍潭 圓山 民權西路 雙連 台大醫院 中正紀念堂 東門 大安森林公園 信義安和 象山 松山 南京三民 台北小巨蛋 松江南京 北門 小南門 古亭 台電大樓 公館'.split(
        ' '
      )[i] +
      '站' +
      (n && i === 17 ? ' 捷運大安站' : '')
  )
)
once('P192', (n) =>
  repeat(
    19,
    (i) =>
      '港鐵' +
      '中環 金鐘 灣仔 銅鑼灣 天后 炮台山 北角 鰂魚涌 太古 西灣河 筲箕灣 杏花邨 柴灣 堅尼地城 香港大學 西營盤 上環 尖沙咀 佐敦'.split(
        ' '
      )[i] +
      '站A出口' +
      (i === 14 && n ? ' 港鐵香港站B出口' : '')
  )
)
// A single active author may meet personal thresholds but cannot win a comparison by default.
once(
  'I006',
  (n) => {
    repeat(100, 'x', 5 * H)
    if (n) say(D, 1)
  },
  0
)
once('Y040', (n) => {
  repeat(100, phrase)
  if (n) say(D, 1, phrase)
})
edge(
  'I028',
  30,
  (n) => {
    repeat(25, 'jio me', 0, 1, 1)
    repeat(n, 'jio me', D)
  },
  0
)
edge(
  'P026',
  5,
  (n) => repeat(1000, long(n)),
  0,
  (n) => n < 5
)
edge(
  'P134',
  10,
  (n) => {
    say(0)
    say(30 * D, 1)
    say(30 * D + n)
  },
  0,
  (n) => n <= 10
)
edge('M154', 101, (n) => each(200, (i) => pair(2 * i, i < n ? '哈哈哈' : 'wkwk', 'wkwk')))
edge('M042', 7, (n) =>
  days(n, (t) => {
    say(t - 5 * H, 1, '早安')
    say(t + 9 * H, 0, '晚安')
  })
)
edge(
  'M112',
  3,
  (n) => pair(0, long(n) + '？', long(300)),
  -1,
  (n) => n <= 3
)
edge('H056', 12, (n) => {
  const a = long(n)
  const r = say(-90 * D, 1, a)
  say(0, 0, a)
  say(1, 1, '找到', r)
})
once('C169', (n) => {
  say(date(2024, 9, 17), 0, '烤肉')
  say(n ? date(2024, 9, 18) : date(2023, 9, 29), 1, '烤肉')
})
once('C170', (n) => {
  say(date(2024, 2, 10), 0, '撈生')
  say(n ? date(2024, 2, 11) : date(2023, 1, 22), 1, '撈生')
})
// Use ordinary messages outside the observation period so 2022–2024 are complete years.
// Group all probes for one rule in a single test and reuse the in-memory schema.
const scenarios = Map.groupBy(definitions, (x) => x.id)
const requested = process.argv.slice(2)
let positive = 0,
  negative = 0
try {
  for (const id of requested.length ? requested : scenarios.keys()) {
    await test(id + ' ' + catalog[id][2], async () => {
      for (const { values, make, expected, who } of scenarios.get(id)) {
        for (const n of values) {
          serial = 0
          db.transaction(() => {
            db.exec('DELETE FROM message')
            say(date(2021, 12, 1) + 123, 1)
            make(n)
            say(date(2025, 12, 1) + 123, 0)
          })
          const result = await getPrivateAchievements(db, {
            seconds: true,
            events: true,
            telegram: false,
            whatsapp: false,
          })
          const owners = [...new Set(result.awards.filter((a) => a.id === id).map((a) => a.person))]
          const hit = expected(n)
          if (hit) positive++
          else negative++
          assert.ok(!result.incomplete, id + ' incomplete at ' + n)
          assert.deepEqual(owners, hit ? [who] : [], id + ' at ' + n)
        }
      }
    })
  }
} finally {
  db.close()
}
console.log({ groups: new Set([...scenarios.keys()].map((id) => catalog[id][0])).size, positive, negative })
