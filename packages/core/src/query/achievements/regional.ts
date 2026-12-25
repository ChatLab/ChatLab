import { diningDistrict } from './resources'
import { type Ledger, type Msg, type Year, Counts, people, calendar } from './model'

function lexicon(groups: Record<string, string>) {
  const map = new Map<string, string>()
  for (const [key, list] of Object.entries(groups)) for (const s of list.split('|')) map.set(s, key)
  return map
}
export const goodnight = lexicon({
  zh: '晚安|晚安啦|晚安喔|晚安安|晚安呀|晚安囉|好夢|好梦|早點睡|晚安哦',
  yue: '早唞|早抖|早啲唞',
  en: 'gn|goodnight|good night|sweet dreams',
  ja: 'おやすみ|おやすみなさい',
  ko: '잘 자|잘자|안녕히 주무세요',
  vi: 'chúc ngủ ngon',
  th: 'ฝันดี|ราตรีสวัสดิ์',
  ms: 'selamat malam',
  fr: 'bonne nuit',
  es: 'buenas noches',
  de: 'gute nacht',
})
const thanks = lexicon({
  zh: '謝謝|谢谢|感謝|感谢',
  en: 'thanks|thank you|thx',
  yue: '唔該|唔該晒|多謝晒',
  ja: 'ありがとう|ありがとうございます',
  ko: '감사합니다|고마워',
  ms: 'terima kasih',
  vi: 'cảm ơn',
  th: 'ขอบคุณ',
  fr: 'merci',
  es: 'gracias',
})
const phrases = lexicon({
  zh: '你好|好的|吃飯了嗎|吃了嗎|沒問題|知道了|我愛你|明天見|再見|沒關係|早安|早上好',
  en: 'yes|no|ok|hello|how are you|good morning|see you|i love you|no problem|bye|sorry|wait for me',
  ms: 'apa khabar|selamat pagi|jom makan|sama sama',
  ja: 'おはよう|こんにちは|大丈夫',
  ko: '안녕하세요|사랑해',
  th: 'สวัสดี',
  vi: 'xin chào|tạm biệt',
  yue: '得閒飲茶|食咗未|冇問題|早晨',
})
export const language = (t: string) => phrases.get(t) || goodnight.get(t) || thanks.get(t) || ''
const groups = [
  /謝謝|早安|你好|明天見|沒問題|谢谢|没问题/,
  /\b(?:thank you|hello|good morning|please|tomorrow|i love you|sorry|want|need|going|today)\b/,
  /唔該|食咗|翻工|冇問題|點解|唔係|睇下/,
  /\b(?:jom|makan|terima kasih|selamat|sudah|belanja|saya|boleh|mahu)\b/,
  /ありがとう|こんにちは|おはよう/,
  /안녕|감사합니다/,
  /xin chào|cảm ơn/,
  /ขอบคุณ|สวัสดี/,
]
const brands = [/小七|7-?11|7-eleven/, /全家|familymart/, /萊爾富|hi-life/, /ok超商|ok mart/]
const drinks =
  '珍珠奶茶 奶茶 紅茶 綠茶 青茶 冬瓜茶 鐵觀音 烏龍茶 水果茶 奶綠 鮮奶茶 多多綠 蜂蜜綠茶 檸檬茶 檸檬綠 冬瓜檸檬 百香綠 四季春 阿華田 仙草奶凍 拿鐵 美式咖啡 可可 芋頭鮮奶 黑糖鮮奶 金桔檸檬 抹茶'.split(
    ' '
  )
function order(t: string) {
  const names = drinks.filter((v) => t.includes(v)).filter((v, _, a) => !a.some((z) => z !== v && z.includes(v)))
  const sugar = t.match(/全糖|少糖|半糖|微糖|無糖|一分糖|三分糖|七分糖/g)
  const ice = t.match(/正常冰|去冰|少冰|微冰|多冰|常溫|溫的|熱的/g)
  return names.length === 1 && sugar?.length === 1 && ice?.length === 1 ? [names[0], sugar[0], ice[0]] : null
}
const can = new Set(
  'can|can lah|can or not|can anot|can meh|can lor|can ah|can leh|can liao|can can|can one|can mah|can hor|can bo|can already'.split(
    '|'
  )
)
const agree = new Set('好喔 好ㄛ 豪喔 豪ㄛ 好哦 好噢 豪哦 豪噢 好唷 好哇 好哇好哇 好啊'.split(' '))
const cant = /[啦喇呀啊吖喎囉啫啩㗎嘎哩咩呢嘛嘅噃吓嘞咯喔架添啲嘢]+$/u
const local = /\b(lah|leh|lor|meh|mah|hor|ah)$/
const airport =
  '中環 金鐘 灣仔 銅鑼灣 天后 炮台山 北角 鰂魚涌 太古 西灣河 筲箕灣 杏花邨 柴灣 堅尼地城 香港大學 西營盤 上環 尖沙咀 佐敦 油麻地 旺角 太子 深水埗 長沙灣 荔枝角 美孚 荃灣 東涌 九龍塘 九龍 香港 沙田 大圍 大埔墟 將軍澳 觀塘 旺角東 黃大仙 鑽石山 紅磡'.split(
    ' '
  )
const taipei =
  '台北車站 市政府 中山 西門 忠孝復興 忠孝敦化 台北101/世貿 淡水 紅樹林 北投 芝山 士林 劍潭 圓山 民權西路 雙連 台大醫院 中正紀念堂 東門 大安森林公園 大安 信義安和 象山 松山 南京三民 台北小巨蛋 松江南京 北門 小南門 古亭 台電大樓 公館 萬隆 景美 大坪林 七張 新店 板橋 府中 龍山寺 南港 昆陽 永春 國父紀念館 善導寺 忠孝新生'.split(
    ' '
  )
// Consume the longest name at each position, while allowing separate mentions of shorter names.
function alternatives(names: string[]) {
  return [...names].sort((a, b) => b.length - a.length).join('|')
}
const drinkNames = new RegExp(alternatives(drinks), 'g')
const taipeiNames = new RegExp('捷運(' + alternatives(taipei) + ')|(' + alternatives(taipei) + ')(?=站)|台北車站', 'g')
const hongKongNames = new RegExp('港鐵(' + alternatives(airport) + ')|(' + alternatives(airport) + ')(?=站)', 'g')
const breakfast =
  '蛋餅 蘿蔔糕 飯糰 漢堡 燒餅 油條 饅頭 吐司 鐵板麵 三明治 厚片 豆漿 米漿 奶茶 薯餅 煎餃 小籠包 粥 荷包蛋 貝果'.split(
    ' '
  )
const diner =
  '菠蘿油 西多士 餐蛋麵 公仔麵 魚蛋粉 蛋撻 叉燒飯 燒味飯 乾炒牛河 通粉 滑蛋牛肉飯 焗豬扒飯 奶油豬 奶醬多 腿蛋治 公司三文治 咖喱飯 雲吞麵 沙嗲牛麵 鴛鴦 凍檸茶 奶茶 檸水 叉燒包'.split(
    ' '
  )
const slang =
  '484 94狂 森77 母湯 可愛der 真ㄉ 豪ㄘ 偶素 醬子 神馬 口以 好ㄛ 豪喔 蝦米 甘蝦 拍謝 水喔 ㄏㄏ ㄎㄎ ㄅㄅ 對ㄅ 安捏 ㄎ以 超ㄎㄧㄤ 甘安捏 87分'.split(
    ' '
  )
const adjust = '少甜 走甜 走冰 少冰 多冰 飛冰 走奶 加底 走青 走蔥 走辣 多奶 少奶 加蛋 少飯'.split(' ')
const scripts = [
  /\p{Script=Han}/u,
  /\p{Script=Latin}/u,
  /\p{Script=Bopomofo}/u,
  /\p{Script=Hiragana}/u,
  /\p{Script=Katakana}/u,
  /\p{Script=Hangul}/u,
  /\p{Script=Thai}/u,
  /\p{Script=Arabic}/u,
  /\p{Script=Cyrillic}/u,
  /\p{Script=Devanagari}/u,
  /\p{Script=Tamil}/u,
  /\p{Script=Greek}/u,
]
const pairs = (s: string) =>
  new Map(
    s.split('|').map((v) => {
      const [a, b] = v.split('=')
      return [a, b]
    })
  )
const hk = pairs(
  'nei hou=你好|nei ho=你好|m goi=唔該|dor je=多謝|ho ah=好呀|ho la=好啦|dim gai=點解|dim suen=點算|dim ar=點呀|hai ar=係呀|m hai=唔係|m dak=唔得|m zi=唔知|m ming=唔明|m sai=唔使|mo man tai=冇問題|mo ye=冇嘢|sik jor mei=食咗未|fan gung=返工|fong gung=放工|ho leng=好靚|ho chi=好似|ho gui=好攰|ho ho siu=好好笑|zou san=早晨|zou tau=早唞|zou mat=做乜|hai bin=喺邊|dai yat=第一|ga yau=加油|hai lor=係囉|hou la=好啦|siu sei=笑死|deng yat deng=等一等'
)
const vi = pairs(
  'xin chào=xin chao|cảm ơn bạn=cam on ban|chúc ngủ ngon=chuc ngu ngon|chào buổi sáng=chao buoi sang|tạm biệt=tam biet|hẹn gặp lại=hen gap lai|không có gì=khong co gi|đi ăn không=di an khong|bạn khỏe không=ban khoe khong|mình khỏe=minh khoe|xin lỗi=xin loi|không sao đâu=khong sao dau|chúc mừng sinh nhật=chuc mung sinh nhat|chúc mừng năm mới=chuc mung nam moi|đi đâu vậy=di dau vay|đợi một chút=doi mot chut|đi làm chưa=di lam chua|đang làm gì=dang lam gi|ăn cơm chưa=an com chua|về nhà chưa=ve nha chua|anh yêu em=anh yeu em|em yêu anh=em yeu anh|ngủ ngon nhé=ngu ngon nhe'
)
export class Regional {
  private seen = new Counts()
  private styles = new Map<string, Set<string>>()
  private totals = [0, 0]
  private trad = [0, 0]
  private matching = new Map<string, number>()
  private finish(book: Ledger, day: number) {
    if (
      this.totals.every((v) => v >= 200) &&
      people.some((i) => this.trad[i] >= 0.8 * this.totals[i] && this.trad[1 - i] <= 0.2 * this.totals[1 - i])
    )
      book.win('M153', day)
  }
  process(book: Ledger, m: Msg, y: Year, d: Counts) {
    const { p, day, clean: t, hour: h, minute } = m,
      u = y.person[p]
    if (!t) return
    if (/發票對獎|對發票|發票中獎|統一發票開獎/.test(t)) d.set('invoice', d.n('invoice') | (1 << p))
    const district = diningDistrict(t)
    if (district) {
      this.seen.set('district' + p, 1)
      this.seen.set(district, 1)
      if (this.seen.has('district' + (1 - p)) && [...this.seen.keys()].filter((k) => k.endsWith('區')).length >= 18)
        book.win('C154', day, -1, 18)
    }
    const count = (id: string, n: number, stamp?: number) => book.count(id, day, p, n, stamp)
    const collect = (id: string, n: number, key: string) => book.collect(id, day, p, n, key)
    const list = (id: string, n: number, items: string[]) => {
      for (const k of items) if (t.includes(k)) collect(id, n, k)
    }
    const ending = (id: string, n: number, tail: string) => {
      const base = t.slice(0, -tail.length).trim()
      if (!base || (id === 'P205' && !/^[a-z ]+$/.test(base))) return
      const key = id + p + base
      if (!this.styles.has(key)) {
        this.styles.set(key, new Set())
      }
      const set = this.styles.get(key)!
      set.add(tail)
      if (set.size >= n) book.win(id, day, p, n)
    }
    scripts.forEach((re, i) => {
      if (re.test(t)) d.set('script' + i, 1)
    })

    const trad = /[這個們說話時還點來過嗎麼學會愛謝裡見聽讓給寫覺對買開門問飯體貓車國]/.test(t)
    const simp = /[这个们说话时还点来过吗么学会爱谢里见听让给写觉对买开门问饭体猫车国]/.test(t)
    if (trad !== simp && !m.reply && !m.url && !/轉發|转发/.test(t)) {
      this.totals[p]++
      if (trad) this.trad[p]++
      this.finish(book, day)
    }
    if (goodnight.has(t)) {
      collect('P142', 15, t)
      u.quarters[Math.floor(calendar(day).getUTCMonth() / 3)].goodnight.add(t)
    }
    if (thanks.has(t)) collect('P209', 5, thanks.get(t)!)
    const bop = t.match(/[ㄅ-ㄩ]/g)
    if (bop) {
      count('P158', 500)
      for (const c of bop) collect('P159', 37, c)
      if (/\p{Script=Han}/u.test(t) && /[a-z]/.test(t)) count('P166', 30)
      for (const symbol of bop) u.bop.add(symbol)
    }
    if (agree.has(t)) collect('P163', 8, t)
    if (/484[啊呀有要你]|你484|94狂|87分|87喔/.test(t)) count('P161', 100)
    if (/可愛der|真ㄉ|好ㄉ/.test(t)) count('P162', 100)
    if (/母湯|拍謝|歹勢|甘蝦|呷飽未|安捏/.test(t)) count('P165', 100)
    if (/^(卡|卡位|先卡|卡後續)$/.test(t)) count('P170', 50)
    if (h >= 5 && h < 11) {
      list('P171', 15, breakfast)
      if (/大冰奶|大杯冰奶茶/.test(t)) count('P172', 30)
    }
    if ((h >= 22 || h < 3) && /鹽酥雞|鹹酥雞|滷味|雞排/.test(t)) count('P173', 50, day - Number(h < 3))
    if (/捷運|站/.test(t)) for (const v of t.matchAll(taipeiNames)) collect('P174', 30, v[1] ?? v[2] ?? v[0])
    if (/(?:^|[^a-z0-9])[a-z]\d?\s*出口|出口\s*[a-z]\d?(?![a-z0-9])/.test(t)) {
      count('P193', 30)
      for (const v of t.matchAll(hongKongNames)) collect('P192', 20, v[1] ?? v[2])
    }
    if (t.includes('過海') && /港島|九龍|旺角|銅鑼灣|中環|尖沙咀/.test(t)) count('P194', 20)
    if (/[一-龥ㄅ-ㄩ]/.test(t)) {
      list('P160', 20, slang)
      list('P187', 20, diner)
      list('P190', 10, adjust)
      for (const name of t.matchAll(drinkNames)) collect('P154', 20, name[0])
      const drink = drinks.some((v) => t.includes(v))
      if (drink && /珍珠|波霸|粉圓/.test(t)) count('P156', 100)
      if (drink && t.includes('微糖') && t.includes('少冰')) count('P152', 30)
      if (/清心福全|五十嵐|50嵐|迷客夏|可不可熟成紅茶|茶湯會|麻古茶坊|珍煮丹|一沐日|龜記/.test(t))
        count('P155', 50, day)
      const choice = drink ? order(t) : null
      if (choice) {
        u.sweets.add(choice[1])
        const key = choice.join('/')
        if (this.seen.add(p + key) >= 30) book.win('P157', day, p, 30)
        if (this.seen.get(1 - p + '#' + key) === day && this.matching.get(key) !== day) {
          this.matching.set(key, day)
          if (this.seen.add('#' + key) >= 3) book.win('M121', day, -1, 3)
        }
        this.seen.set(p + '#' + key, day)
      }
      if (/凍檸茶|凍檸水|冻柠茶|冻柠水/.test(t)) count('P188', 100)
      if ((drink || /凍檸茶|凍檸水|鴛鴦/.test(t)) && adjust.slice(0, 7).some((v) => t.includes(v))) count('P189', 30)
      if (minute >= 915 && minute < 945 && /飲茶|下午茶/.test(t)) count('P191', 20, day)
      if (/等我 check|幫我 check/.test(t)) count('P184', 50)
    }
    const tail = t.match(cant)?.[0]
    if (tail) {
      u.tails.add(tail)
      for (const c of tail) collect('P175', 20, c)
      if (tail.endsWith('啦')) count('P176', 501)
      if (tail.endsWith('啫')) count('P177', 101)
      if (tail.length >= 2 && tail.length <= 4 && new Set(tail).size >= 2) collect('P178', 30, tail)
      if (tail.length === 3 && new Set(tail).size >= 2) count('P179', 30)
      ending('P180', 8, tail)
    }
    if (hk.has(t)) collect('P183', 30, t)
    for (const [id, dict, n] of [
      ['P186', hk, 10],
      ['P230', vi, 20],
    ] as const) {
      for (const [a, b] of dict)
        if (a === t || b === t) {
          this.seen.set(p + t, 1)
          if (this.seen.has(p + (a === t ? b : a))) collect(id, n, b)
        }
    }
    if (t.includes('打包給我') && !/檔案|文件|zip/.test(t)) count('P214', 100)
    const drinkVi = t.match(/cà phê|trà sữa/g)
    if (drinkVi?.length === 1) u.coffee.add(drinkVi[0])
    if (groups.filter((re) => re.test(t)).length >= 4) book.win('P211', day, p, 4)
    if (!/[a-z]/.test(t)) return
    if (/\b(?:follow up|update|confirm)\b/.test(t) && d.add('office' + p) >= 5) book.win('P185', day, p, 5)
    if (can.has(t)) collect('P196', 10, t)
    if (/\bcan(?:\s+can){4}\b/.test(t)) book.win('P197', day, p, 5)
    const end = t.match(local)?.[1]
    if (end) {
      u.asian.add(end)
      collect('P203', 7, end)
      ending('P205', 6, end)
      if (end === 'lah') count('P200', 1000)
      if (end === 'meh') count('P201', 300)
    }
    if (/^[a-z ]+$/.test(t)) {
      u.add('english')
      if (end) u.add('local')
      if (t.length <= 60) u.words.add(t)
    }
    if (groups[1].test(t) && groups[3].test(t) && scripts[0].test(t)) count('P206', 50)
    if (/\b(?:jio me|jio you|jio u|jio makan|jio for|jio lunch)\b/.test(t)) u.add('jio')
    if (/\btapau\b/.test(t) && !t.includes('打包給我') && !/檔案|文件|zip/.test(t)) count('P214', 100)
    if (/\bwala[ou]\b/.test(t)) count('P215', 300)
    if (/\b(?:chope|choping)\b/.test(t)) count('P217', 30)
    const kopi = t.match(/\bkopi(?: [oc])?(?: kosong| siew dai| gah dai| peng| kau| po){0,2}\b/)?.[0]
    if (kopi) {
      if (kopi !== 'kopi') collect('P218', 10, kopi)
      if (kopi === 'kopi o kosong') count('P219', 30)
    }
    const drink = t.match(/\b(?:kopi|teh|milo|bandung|horlicks|neslo)\b/)?.[0]
    if (drink) {
      if ((drink === 'kopi' || drink === 'teh') && d.add('kopi' + p) === 1) u.add('kopiDays')
      u.drinks.add(drink)
      if (/siew dai|少甜/.test(t)) count('P220', 50)
    }
    if (/^(wk){2,}$/.test(t)) count('P225', 500)
    const sana = t.match(/\b(?:sana all|sana ol|na ol|sanaol|sana oll|sana al)\b/)?.[0]
    if (sana) {
      count('P226', 100)
      collect('P227', 5, sana.replaceAll(' ', ''))
    }
  }
}

export function regionalSegment(book: Ledger, s: Msg[], closed = false) {
  const d = s[s.length - 1].day
  const mask = new Counts()
  const mark = (k: string, p: number) => mask.set(k, mask.n(k) | (1 << p))
  const both = (k: string) => mask.n(k) === 3
  const pair = (k: string, z: string) => mask.n(k) && mask.n(z) && (mask.n(k) | mask.n(z)) === 3
  let prev: Msg | undefined,
    bo = 0,
    roman = 0,
    lang = 0,
    han = 0
  const languages = ['', ''],
    scripts = ['', '']
  for (const [index, m] of s.entries()) {
    const { p, clean: t, day, hour } = m
    if (hour >= 18) {
      if (/颱風/.test(t)) mark('wind' + day, p)
      if (/停班|停課|放假|颱風假/.test(t)) mark('holiday' + day, p)
      if (pair('wind' + day, 'holiday' + day)) book.count('C150', day, -1, 5, day)
      if (/\bot\b|加班/.test(t)) mark('ot' + day, p)
      if (both('ot' + day)) book.count('C157', day, -1, 20, day)
    }
    if (/菠蘿油/.test(t)) mark('bun', p)
    if (/奶茶/.test(t)) mark('tea', p)
    if (/打風|八號波|八號風球/.test(t)) mark('storm', p)
    if (/返工|開工/.test(t)) mark('work', p)
    if (/肉圓|粽子/.test(t)) mark('food', p)
    if (t.includes('南部')) mark('south', p)
    if (t.includes('北部')) mark('north', p)
    if (/\bmamak\b/.test(t)) mark('mamak', p)
    if (/\broti canai\b|\bteh tarik\b|\bnasi lemak\b/.test(t)) mark('meal', p)
    if (/kaya toast|咖椰吐司/.test(t)) mark('toast', p)
    if (/半熟蛋|half boiled eggs?/.test(t)) mark('egg', p)
    if (/\bkopi\b/.test(t)) mark('kopi', p)
    if (/belanja|請客|请客/.test(t)) mark('treat', p)
    if (
      /改天約|改天约|得閒約|遲啲約|next time jio/.test(t) ||
      (/改天|下次|得閒|next time/.test(t) && /吃飯|吃饭|食飯|見面|见面|飲茶|jio/.test(t))
    )
      mark('later', p)
    if (order(t)) mark('order', p)
    brands.forEach((r, i) => {
      if (r.test(t)) {
        mark('store', p)
        mark('b' + i, p)
      }
    })
    groups.forEach((r, i) => {
      if (r.test(t)) {
        mark('languages', p)
        mark('l' + i, p)
      }
    })
    const alt = prev && !prev.uncertain && !m.uncertain && prev.p !== p
    const x = language(t),
      z = /^[\p{Script=Han}\p{P}\s]+$/u.test(t) && /\p{Script=Han}/u.test(t) ? 'zh' : x === 'en' ? 'en' : ''
    bo = /^[ㄅ-ㄩˇˊˋ˙\p{P}\s]+$/u.test(t) && /[ㄅ-ㄩ]/.test(t) ? (alt ? bo + 1 : 1) : 0
    roman = hk.has(t) ? (alt ? roman + 1 : 1) : 0
    const chain = (v: string, a: string[], n: number) => {
      if (m.uncertain || !v) return 0
      if (prev && prev.p === p) return a[p] === v ? n : 0
      return alt && n && a[1 - p] !== v && (n === 1 || a[p] === v) ? n + 1 : 1
    }
    lang = chain(x, languages, lang)
    languages[p] = x
    han = chain(z, scripts, han)
    scripts[p] = z
    if (bo >= 5) book.win('M122', day)
    if (roman >= 5) book.win('M130', day)
    if ((closed && !s[index + 1]) || (s[index + 1] && s[index + 1].p !== p && !s[index + 1].uncertain)) {
      if (lang >= 10) book.win('M138', day)
      if (han >= 10) book.win('M131', day)
    }
    if (alt && prev) {
      const a = t.match(cant)?.[0],
        b = prev.clean.match(cant)?.[0]
      if (a && b && a !== b && t.length > a.length && t.slice(0, -a.length) === prev.clean.slice(0, -b.length))
        book.count('M128', day, -1, 50)
    }
    prev = m
  }
  if (pair('bun', 'tea')) book.win('C153', d)
  if (pair('storm', 'work')) book.win('C155', d)
  if (s.some((x) => x.p !== s[0].p) && mask.has('food') && mask.has('north') && mask.has('south')) book.win('H086', d)
  if (pair('mamak', 'meal')) book.count('C161', d, -1, 30)
  if (
    mask.has('toast') &&
    mask.has('egg') &&
    mask.has('kopi') &&
    (mask.n('toast') | mask.n('egg') | mask.n('kopi')) === 3
  )
    book.win('C162', d)
  if (both('order')) book.win('M119', d)
  if (both('store') && brands.filter((_, i) => mask.has('b' + i)).length >= 3) book.count('C152', d, -1, 10)
  if (both('languages') && groups.filter((_, i) => mask.has('l' + i)).length >= 4) book.win('C158', d)
  if (both('treat')) book.count('M139', d, -1, 20)
  return mask.n('later')
}
