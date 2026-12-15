// Multilingual keyword lists (English, Bahasa Melayu incl. casual/SMS spellings, Mandarin).
import type { CategoryId } from '@/data/types'

export const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  another: 1, single: 1, couple: 2,
  satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7, lapan: 8, sembilan: 9, sepuluh: 10,
  sebiji: 1, secawan: 1, sekotak: 1, seketul: 1, sepinggan: 1, sebungkus: 1, sebuah: 1,
  一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,

}

export const ORDINAL_WORDS: Record<string, number> = {
  first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, last: -1,
  pertama: 1, kedua: 2, ketiga: 3, keempat: 4, terakhir: -1, 'yang last': -1,
  第一: 1, 第二: 2, 第三: 3, 第四: 4, 最后: -1,

}

/** Words that mark a clause boundary (besides punctuation). */
export const CONNECTORS = [
  ' and ', ' also ', ' plus ', ' then ', ' & ', ' dan ', ' serta ', ' lepas tu ', ' pastu ', ' lagi satu ',
  '和', '还有', '还要', '另外', '再来',
]

export const MALAY_MARKERS = [
  'saya', 'aku', 'nak', 'nk', 'mahu', 'mau', 'hendak', 'tak', 'tidak', 'x nak', 'boleh', 'tolong', 'satu', 'dua', 'tiga',
  'empat', 'lima', 'tambah', 'lagi', 'buang', 'batal', 'batalkan', 'tukar', 'ganti', 'air', 'minuman', 'makan', 'minum',
  'ada', 'apa', 'yang', 'dengan', 'dan', 'untuk', 'anak', 'anak anak', 'budak', 'pedas', 'sedap', 'murah', 'bawah',
  'kurang', 'besar', 'kecil', 'sederhana', 'sayur', 'ais', 'sos', 'keju', 'bawang', 'tanpa', 'jadikan', 'jadi', 'berapa',
  'harga', 'semua', 'sekali', 'itu', 'ini', 'je', 'jer', 'sahaja', 'saja', 'lah', 'kan', 'ke', 'pun', 'dah', 'sudah',
  'belum', 'siap', 'mana', 'bila', 'lama', 'terima kasih', 'hai', 'helo', 'selamat', 'pesanan', 'cadangkan', 'cadang',
  'syorkan', 'lapar', 'dahaga', 'haus', 'sarapan', 'kanak kanak', 'ya', 'cukup', 'kedua', 'pertama', 'bagi', 'beri',
  'kat', 'sikit', 'banyak', 'takde', 'tiada', 'hantar', 'sahkan', 'bayar', 'macam mana', 'pagi', 'petang', 'malam',
  'kosongkan', 'keluarkan', 'jangan', 'letak', 'gak', 'jugak', 'juga', 'nya', 'mcm', 'xnak', 'takmo', 'payah',
]

export const ENGLISH_MARKERS = [
  'i', "i'm", 'im', 'i’d', "i'd", "i'll", 'want', 'would', 'like', 'can', 'could', 'get', 'have', 'what', 'the', 'a', 'an',
  'and', 'with', 'without', 'no', 'please', 'add', 'remove', 'make', 'change', 'my', 'me', 'for', 'under', 'some',
  'something', 'recommend', 'drinks', 'do', 'you', 'is', 'it', 'one', 'two', 'three', 'order', 'cancel', 'large',
  'medium', 'meal', 'second', 'first', 'hungry', 'children', 'kids', 'thanks', 'thank', 'hi', 'hello', 'how', 'much',
  'give', 'also', 'more', 'another', 'instead', 'show', "that's", 'all', 'done', 'yes', 'okay', 'where', 'food', 'to',
  'of', 'any', 'today', 'need', 'take', 'just', 'got', 'need', 'there', 'are', 'drink', 'size', 'upsize', 'swap',
]

// ───────── Intents ─────────
export const W = {
  add: ['add', 'i want', 'i would like', "i'd like", 'i’d like', 'can i get', 'can i have', 'could i get', 'could i have',
    'give me', 'get me', "i'll have", "i'll take", 'i will have', 'i will take', 'let me get', 'let me have', 'one more',
    'nak', 'nk', 'mahu', 'mau', 'hendak', 'tambah', 'bagi', 'beri', 'order', 'pesan',
    '我要', '要', '来', '加', '点', '再来', '给我'],
  remove: ['remove', 'delete', 'take out', 'take off', 'drop', 'get rid of', "don't want", 'dont want', 'do not want', 'no more',
    'buang', 'keluarkan', 'tak jadi', 'tak nak', 'taknak', 'tknak', 'tanak', 'tk nak', 'x nak', 'xnak', 'takmo', 'tak mahu', 'tak mau', 'batal', 'cancel',
    '不要了', '不要', '去掉', '删除', '删掉', '拿掉', '取消', '退掉',],
  modify: ['make', 'change', 'switch', 'swap', 'replace', 'upsize', 'upgrade', 'turn', 'jadikan', 'jadi', 'tukar', 'ganti',
    'ubah', 'besarkan', '改', '换', '改成', '换成', '加大', '升级'],
  swap: ['change', 'swap', 'switch', 'replace', 'instead', 'tukar', 'ganti', 'jadi', 'change to', 'switch to',
    '换', '改', '换成', '改成'],
  drinkIntro: ['drink', 'drinks', 'beverage', 'air', 'minuman', 'minum', '饮料', '饮品', '喝'],
  sideIntro: ['side', 'sampingan', '小食', '配餐'],
  with: ['with', 'dengan', 'sama', '配', '加上'],
  cancelOrder: ['cancel', 'batal', 'batalkan', 'cancel order', 'cancel my order', 'tak jadi order', '取消'],
  clear: ['start over', 'clear', 'clear everything', 'remove everything', 'remove all', 'delete all', 'empty', 'kosongkan',
    'buang semua', 'mula semula', '全部清除', '清空', '重新'],
  review: ['my order', 'the order', 'what did i order', "what's in my order", 'order summary', 'review', 'check order',
    'check my order', 'see my order', 'show my order', 'bill', 'how much', 'total', 'berapa', 'jumlah', 'semak', 'tengok pesanan',
    'pesanan saya', 'order saya', 'semua sekali', 'kira', '我的订单', '多少钱', '总共', '一共', '看订单', '看看订单', '账单',],
  checkout: ["that's all", 'that is all', "that's it", 'that is it', 'thats all', 'thats it', 'done', 'finish', 'confirm',
    'checkout', 'check out', 'place order', 'place my order', 'place the order', 'submit', 'ready to order', 'send it',
    'send to kitchen', 'itu je', 'itu sahaja', 'itu saja', 'dah cukup', 'cukup', 'sahkan', 'hantar', 'dah siap order',
    '就这些', '就这样', '确认', '下单', '可以了', '好了'],
  status: ['where is my food', "where's my food", 'wheres my food', 'how long', 'status', 'is my order ready', 'ready yet',
    'my food', 'still waiting', 'mana makanan', 'lama lagi', 'dah siap', 'siap ke', 'bila siap', 'lambat', 'mana order',
    '我的餐呢', '好了吗', '要多久', '还要多久', '还没好'],
  staff: ['call staff', 'call a staff', 'call someone', 'someone come', 'come to my table', 'waiter', 'waitress', 'crew', 'human', 'manager', 'speak to someone',
    'panggil', 'staff', 'pekerja', 'pelayan', '服务员', '叫人', '工作人员'],
  thanks: ['thank', 'thanks', 'thank you', 'tq', 'ty', 'terima kasih', 'trima kasih', 'makasih', '谢谢', '多谢', '感谢'],
  greet: ['hi', 'hello', 'hey', 'hai', 'helo', 'hallo', 'assalamualaikum', 'salam', 'selamat pagi', 'selamat petang',
    'selamat malam', 'good morning', 'good afternoon', 'good evening', '你好', '您好', '哈喽', '嗨'],
  help: ['help', 'how does this work', 'what can you do', 'how to order', 'macam mana', 'cara order', '怎么用', '帮助', '怎么点',],
  yes: ['yes', 'yeah', 'yep', 'yup', 'sure', 'ok', 'okay', 'alright', 'please do', 'go ahead', 'ya', 'boleh', 'betul', 'ok lah',
    'okay lah', 'jom', 'baik', 'set', '好', '好的', '是', '可以', '对', '行'],
  no: ['no', 'nope', 'no thanks', 'no thank you', 'nah', 'not now', 'tak', 'tidak', 'tak payah', 'takpe', 'tak apa', 'xpe',
    'tak perlu', '不用', '不了', '不要了', '算了'],
  question: ['do you have', 'do you sell', 'got any', 'you got', 'is there', 'are there', 'what is', "what's", 'whats',
    'how much is', 'how much for', 'tell me about', 'ada tak', 'ada ke', 'ada x', 'apa itu', 'apa tu', 'berapa harga',
    '有没有', '有吗', '是什么', '多少钱'],
  recommend: ['recommend', 'recommendation', 'suggest', 'suggestion', "what's good", 'what is good', 'whats good', 'popular',
    'best', 'favourite', 'favorite', 'signature', 'hungry', 'what should i', 'what can i get', 'what can i have', 'any ideas',
    'cadang', 'cadangkan', 'syor', 'syorkan', 'sedap', 'lapar', 'apa yang best', 'apa yang sedap', 'apa best',
    '推荐', '好吃', '招牌', '饿', '吃什么'],
  menu: ['menu', 'everything', 'what do you have', 'what do you sell', 'apa ada', 'ada apa', '菜单', '有什么'],
  all: ['all', 'both', 'them', 'everything', 'each', 'semua', 'kedua dua', 'dua dua', '都', '全部', '两个都'],
  it: ['it', 'that', 'this one', 'itu', 'ini', 'tu', '这个', '那个'],
}

export const QUALIFIERS = {
  kids: ['kid', 'kids', 'child', 'children', 'son', 'daughter', 'toddler', 'little one', 'anak', 'budak', 'kanak kanak', 'cucu',
    '孩子', '小孩', '儿童', '小朋友', '孙子'],
  spicy: ['spicy', 'hot and spicy', 'pedas', 'berapi', '辣', '香辣'],
  mild: ['not spicy', 'no spicy', 'mild', 'tak pedas', 'tidak pedas', 'tak berapa pedas', '不辣'],
  light: ['light', 'healthy', 'healthier', 'small', 'not too heavy', 'diet', 'ringan', 'sihat', 'kurang kalori', '清淡',
    '健康', '少吃'],
  sharing: ['share', 'sharing', 'family', 'group', 'friends', 'party', 'ramai', 'keluarga', 'kongsi', 'geng', '分享', '家人',
    '一家', '朋友', '大家'],
  value: ['cheap', 'cheapest', 'value', 'budget', 'affordable', 'murah', 'jimat', 'berpatutan', '便宜', '划算', '实惠'],
  breakfast: ['breakfast', 'morning', 'sarapan', '早餐'],
  popular: ['popular', 'best seller', 'bestseller', 'best', 'famous', 'favourite', 'favorite', 'terkenal', 'paling laris',
    'laris', '最受欢迎', '招牌', '热卖'],
}

export const CATEGORY_WORDS: Partial<Record<CategoryId, string[]>> = {
  drinks: ['drink', 'drinks', 'beverage', 'beverages', 'something to drink', 'minuman', 'nak minum', 'air apa', '饮料', '喝的',
    '饮品'],
  desserts: ['dessert', 'desserts', 'sweet', 'sweets', 'something sweet', 'pencuci mulut', 'manis', 'pemanis', '甜点', '甜品',],
  burgers: ['burger', 'burgers', '汉堡'],
  chicken: ['chicken', 'ayam', '鸡', '鸡肉'],
  sides: ['sides', 'side', 'snack', 'snacks', 'sampingan', 'snek', '小食', '小吃'],
  breakfast: ['breakfast', 'sarapan', '早餐'],
  mccafe: ['coffee', 'kopi', 'mccafe', 'mccafé', 'cafe', '咖啡'],
  'happy-meal': ['happy meal', 'happy meals', '开心乐园餐'],
  promos: ['deal', 'deals', 'promo', 'promos', 'promotion', 'promotions', 'offer', 'offers', 'discount', 'special',
    'specials', 'promosi', 'tawaran', 'diskaun', 'potongan', '优惠', '促销', '特价'],
}

// ───────── Item configuration words ─────────
export const SIZE_L = ['large', 'big size', 'besau', 'bsar', 'bigger', 'upsize', 'upsized', 'upsize it', 'besar', 'saiz besar', 'large size',
  '大份', '大杯', '大的', '加大', '大一点']
export const SIZE_M = ['medium', 'regular size', 'normal size', 'sederhana', 'saiz biasa', '中份', '中杯']
export const MEAL_WORDS = ['meal', 'meals', 'set', 'sets', 'set meal', 'set meals', 'combo', 'combos', 'value meal', 'mcvalue', 'mcvalue meal', 'with fries and drink',
  '套餐', '套']
export const ALACARTE_WORDS = ['ala carte', 'a la carte', 'alacarte', 'ala cart', 'a la cart', 'ala kat', 'burger only', 'only the burger', 'just the burger',
  'no meal', 'not a meal', 'burger je', 'burger sahaja', 'burger saja', 'burger jer', 'ala carte je', '单点', '单买', '只要汉堡']

export const FLAVOUR_WORDS: Record<string, string[]> = {
  spicy: ['spicy', 'pedas', '辣', '辣味'],
  regular: ['regular', 'original', 'biasa', 'ori', 'not spicy', 'tak pedas', '原味', '不辣'],
  chocolate: ['chocolate', 'choc', 'coklat', '巧克力'],
  strawberry: ['strawberry', 'strawberi', '草莓'],
}

const NEG_EN = ['no', 'without', 'hold the', 'minus', 'remove the', 'no need', "don't put", 'dont put', 'skip the', 'skip']
const NEG_MS = ['tak nak', 'taknak', 'tknak', 'tanak', 'tk nak', 'x nak', 'xnak', 'takmo', 'tak mahu', 'tak mau', 'tanpa', 'tak payah', 'jangan', 'jgn',
  'tak letak', 'jangan letak', 'tak perlu', 'buang', 'tak pakai', 'xmo', 'tanak']
const NEG_ZH = ['不要', '不加', '去', '免', '走', '别加', '不放', '去掉']

const INGREDIENTS: Record<string, string[]> = {
  'no-lettuce': ['lettuce', 'veg', 'vege', 'veggie', 'veggies', 'vegetable', 'vegetables', 'salad', 'greens', 'sayur', 'sayuran',
    'daun salad', '生菜', '菜', '青菜', '蔬菜'],
  'no-cheese': ['cheese', 'keju', 'cheez', '芝士', '起司'],
  'no-sauce': ['sauce', 'mayo', 'mayonnaise', 'sos', 'mayonis', '酱', '沙拉酱', '酱料'],
  'no-onion': ['onion', 'onions', 'bawang', '洋葱', '葱'],
  'no-pickles': ['pickle', 'pickles', 'jeruk', 'timun', '酸黄瓜'],
  'no-sambal': ['sambal', 'chilli', 'chili', 'cili', '参巴', '辣椒酱'],
  'no-ice': ['ice', 'ais', '冰'],
}

export interface ModPattern {
  mod: string
  phrases: string[]
}

/** Every phrase that expresses a modifier, generated from negation × ingredient lists. */
export const MOD_PATTERNS: ModPattern[] = (() => {
  const out: ModPattern[] = []
  for (const [mod, words] of Object.entries(INGREDIENTS)) {
    const phrases: string[] = []
    for (const w of words) {
      if (/[㐀-鿿]/.test(w)) NEG_ZH.forEach((n) => phrases.push(n + w))
      else {
        NEG_EN.forEach((n) => phrases.push(`${n} ${w}`))
        NEG_MS.forEach((n) => { phrases.push(`${n} ${w}`); phrases.push(`${n} letak ${w}`); phrases.push(`${n} ada ${w}`) })
      }
    }
    out.push({ mod, phrases })
  }
  out.push({ mod: 'extra-cheese', phrases: ['extra cheese', 'more cheese', 'add cheese', 'double the cheese', 'tambah keju',
    'lebih keju', 'tambah cheese', 'extra keju', '加芝士', '多芝士', '双份芝士'] })
  out.push({ mod: 'extra-sauce', phrases: ['extra sauce', 'more sauce', 'extra mayo', 'lebih sos', 'tambah sos', '多酱',
    '加酱'] })
  out.push({ mod: 'less-ice', phrases: ['less ice', 'little ice', 'not too much ice', 'kurang ais', 'sikit ais', 'ais sikit',
    'ais kurang', '少冰', '少一点冰'] })
  return out
})()

/** Words that point at a kind of line, for "make the second burger…" style edits. */
export const KIND_WORDS = {
  burger: ['burger', 'burgers', '汉堡', '堡'],
  meal: ['meal', 'meals', 'set', '套餐'],
  drink: ['drink', 'drinks', 'air', 'minuman', '饮料'],
  chicken: ['chicken', 'ayam', '鸡'],
}
