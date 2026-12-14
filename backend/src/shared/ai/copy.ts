import type { Lang } from '@/data/types'
import type { Suggestion } from './types'

// Conversational copy for the mock waiter, in the four supported languages.
// Malay copy is deliberately casual-Malaysian, the way a real crew member talks.

type Fn = (...a: never[]) => string
type Entry<F extends Fn> = Record<Lang, F>

const rm = (n: number) => (Number.isInteger(n) ? `RM${n}` : `RM${n.toFixed(2)}`)

const R = {
  greet: {
    en: () => "Hi there! I'm your waiter today. Tell me what you feel like eating, or ask me for ideas.",
    ms: () => 'Hai! Saya pelayan anda hari ni. Nak makan apa? Boleh terus order atau minta cadangan.',
    zh: () => '您好！我是今天为您服务的点餐助手。想吃什么直接告诉我，或者让我推荐也可以。',
  },
  help: {
    en: () => 'Just talk to me like a waiter. For example: “Two Big Mac meals, one without onions, drinks change to Milo.” You can also tap any card to add it, and change or cancel anytime before the kitchen starts.',
    ms: () => 'Cakap je macam dengan pelayan. Contoh: “Dua set Big Mac, satu tak nak bawang, air tukar Milo.” Boleh juga tekan kad untuk tambah, dan ubah atau batal sebelum dapur mula masak.',
    zh: () => '像跟服务员说话一样就可以。例如：“两个巨无霸套餐，一个不要洋葱，饮料换美禄。” 也可以直接点卡片加入，厨房开始制作前都能修改或取消。',
  },
  fallback: {
    en: () => "Sorry, I didn't quite catch that. You can tell me a dish, ask “what's good?”, or tap one of these:",
    ms: () => 'Maaf, saya kurang faham. Boleh sebut nama makanan, tanya “apa yang sedap?”, atau tekan salah satu ni:',
    zh: () => '不好意思，我没太听懂。您可以说出餐点名字、问“有什么好吃的？”，或点下面的选项：',
  },
  offTopic: {
    en: () => 'I can only help with food and your order here. How about one of these?',
    ms: () => 'Saya cuma boleh bantu pasal makanan dan pesanan anda. Nak cuba salah satu ni?',
    zh: () => '我只能帮您点餐哦。要不要看看这些？',
  },
  thanks: {
    en: () => "You're welcome! Anything else I can get for you?",
    ms: () => 'Sama-sama! Ada apa-apa lagi?',
    zh: () => '不客气！还需要别的吗？',
  },
  budget: {
    en: (n: number) => `Good news — plenty under ${rm(n)}. These are full meals with fries and a drink:`,
    ms: (n: number) => `Ada banyak bawah ${rm(n)}! Ni semua set lengkap dengan kentang dan air:`,
    zh: (n: number) => `${rm(n)}以下有很多选择！这些都是含薯条和饮料的套餐：`,
  },
  budgetCombos: {
    en: () => 'Or treat yourself with a dessert and still stay under budget:',
    ms: () => 'Atau tambah pencuci mulut, masih bawah bajet:',
    zh: () => '或者加个甜点，也还在预算内：',
  },
  budgetNone: {
    en: (n: number) => `Under ${rm(n)} the best I can do is a small bite:`,
    ms: (n: number) => `Bawah ${rm(n)}, ni pilihan yang ada:`,
    zh: (n: number) => `${rm(n)}以下，可以试试这些小份的：`,
  },
  popular: {
    en: () => "Here's what most people order here. The Spicy Chicken McDeluxe is a Malaysian favourite.",
    ms: () => 'Ni yang paling ramai order. Spicy Chicken McDeluxe memang kegemaran orang Malaysia.',
    zh: () => '这些是大家最常点的。Spicy Chicken McDeluxe 是大马人的最爱。',
  },
  kids: {
    en: () => 'For little ones, Happy Meals are the easy win — not spicy, kid-size drink, and a surprise toy.',
    ms: () => 'Untuk budak-budak, Happy Meal memang terbaik — tak pedas, air saiz kecil, dan ada mainan.',
    zh: () => '小朋友最适合开心乐园餐 — 不辣、儿童份饮料，还有惊喜玩具。',
  },
  kidsExtra: {
    en: () => 'Sweet treats they usually love:',
    ms: () => 'Pencuci mulut yang budak-budak suka:',
    zh: () => '小朋友通常也喜欢这些甜点：',
  },
  spicy: {
    en: () => 'Love some heat? These are our spiciest.',
    ms: () => 'Suka pedas? Ni yang paling berapi.',
    zh: () => '喜欢吃辣？这些最够味。',
  },
  mild: {
    en: () => 'Nothing spicy — these are gentle and comforting:',
    ms: () => 'Yang tak pedas — lembut dan sedap:',
    zh: () => '不辣的选择，温和好吃：',
  },
  light: {
    en: () => 'Something lighter — easy on the tummy:',
    ms: () => 'Yang lebih ringan dan tak berat di perut:',
    zh: () => '比较清淡、不油腻的选择：',
  },
  sharing: {
    en: () => 'Eating together? These are made for sharing and save you money:',
    ms: () => 'Makan ramai-ramai? Ni sesuai untuk kongsi, lebih jimat:',
    zh: () => '一起吃吗？这些适合分享，也更划算：',
  },
  value: {
    en: () => 'Best value on the menu right now:',
    ms: () => 'Paling berbaloi sekarang:',
    zh: () => '目前最划算的选择：',
  },
  breakfast: {
    en: () => "Good morning! Breakfast is served until 11am. Our Nasi Lemak McD is a local favourite:",
    ms: () => 'Selamat pagi! Sarapan sampai 11 pagi. Nasi Lemak McD memang kegemaran ramai:',
    zh: () => '早安！早餐供应到上午11点。椰浆饭是本地人最爱：',
  },
  fullMenu: {
    en: () => "Here's our full menu. Tap a section to browse, then just tell me what you'd like.",
    ms: () => 'Ini menu penuh kami. Tekan satu bahagian untuk tengok, kemudian beritahu saya apa yang anda nak.',
    zh: () => '这是我们的完整菜单。点分类浏览，想吃什么直接告诉我。',
  },
  deals: {
    en: () => "Today's best deals.",
    ms: () => 'Promosi terbaik hari ini.',
    zh: () => '今日优惠：',
  },
  category: {
    en: (c: string) => `Here are our ${c.toLowerCase()}:`,
    ms: (c: string) => `Ni pilihan ${c.toLowerCase()} kami:`,
    zh: (c: string) => `这是我们的${c}：`,
  },
  drinksNote: {
    en: () => 'Any meal can come with any of these — Iced Milo is a local favourite.',
    ms: () => 'Semua set boleh tukar ke mana-mana air ni — Milo ais paling popular.',
    zh: () => '套餐饮料都可以换成这些，冰美禄最受欢迎。',
  },
  menu: {
    en: () => 'Here are a few favourites. You can also open the full menu anytime from the top.',
    ms: () => 'Ni antara kegemaran. Menu penuh pun boleh buka di atas.',
    zh: () => '这些是人气推荐。也可以从上方打开完整菜单。',
  },
  info: {
    en: (name: string) => `Yes, we have the ${name}! Want me to add one?`,
    ms: (name: string) => `Ada, ${name}! Nak saya tambahkan?`,
    zh: (name: string) => `有的，${name}！要帮您加一份吗？`,
  },
  soldOut: {
    en: (name: string, alt: string) => `So sorry — ${name} is sold out today. The ${alt} is a great swap. Want that instead?`,
    ms: (name: string, alt: string) => `Alamak, maaf — ${name} dah habis hari ni. ${alt} pun sedap. Nak yang tu?`,
    zh: (name: string, alt: string) => `非常抱歉，${name}今天卖完了。${alt}也很不错，要换这个吗？`,
  },
  added: {
    en: (s: string) => `Got it! ${s}.`,
    ms: (s: string) => `Baik! ${s}.`,
    zh: (s: string) => `好的！${s}。`,
  },
  addedToOrder: {
    en: (num: string) => `Order ${num} hasn't been started yet, so I've added this to the same order. Tap “Send update” to let the kitchen know.`,
    ms: (num: string) => `Pesanan ${num} belum dimasak lagi, jadi saya tambah dalam pesanan yang sama. Tekan “Hantar kemas kini” untuk maklumkan dapur.`,
    zh: (num: string) => `订单 ${num} 还没开始制作，我已加到同一张订单里。请点“把修改送去厨房”。`,
  },
  newOrderBecause: {
    en: (num: string) => `The kitchen has already started on order ${num}, so I've opened a fresh order for these.`,
    ms: (num: string) => `Pesanan ${num} dah mula dimasak, jadi saya buka pesanan baru untuk ni.`,
    zh: (num: string) => `订单 ${num} 已开始制作，我为这些另开了一张新订单。`,
  },
  mealDefaults: {
    en: (n: number) => (n > 1 ? `They're Medium meals with fries. Upsize to Large for +RM1.50 each?` : `It's a Medium meal with fries. Upsize to Large for +RM1.50?`),
    ms: (n: number) => (n > 1 ? `Saiz sederhana dengan kentang. Nak upsize ke Besar, +RM1.50 setiap satu?` : `Saiz sederhana dengan kentang. Nak upsize ke Besar, +RM1.50?`),
    zh: (n: number) => (n > 1 ? `都是中份套餐配薯条。要升级大份吗？每份 +RM1.50。` : `这是中份套餐配薯条。要升级大份吗？+RM1.50。`),
  },
  makeMeal: {
    en: (diff: string) => `Would you like to make it a meal? Fries and a drink for ${diff} more.`,
    ms: (diff: string) => `Nak jadikan set? Tambah ${diff} dapat kentang dan air.`,
    zh: (diff: string) => `要升级成套餐吗？多 ${diff} 就有薯条和饮料。`,
  },
  removed: {
    en: (s: string) => `Done — removed ${s}.`,
    ms: (s: string) => `Siap — ${s} dah dibuang.`,
    zh: (s: string) => `好的，已移除 ${s}。`,
  },
  notInOrder: {
    en: (s: string) => `I don't see ${s} in your order. Here's what you have:`,
    ms: (s: string) => `${s} tak ada dalam pesanan anda. Ni yang ada:`,
    zh: (s: string) => `您的订单里没有 ${s}。目前的订单是：`,
  },
  emptyOrder: {
    en: () => "Your order is empty right now. What would you like?",
    ms: () => 'Pesanan anda masih kosong. Nak makan apa?',
    zh: () => '您的订单目前是空的。想吃点什么？',
  },
  updated: {
    en: (s: string) => `Done! ${s}.`,
    ms: (s: string) => `Siap! ${s}.`,
    zh: (s: string) => `好了！${s}。`,
  },
  nowLargeMeal: {
    en: (name: string, nth: string) => `The ${nth} ${name} is now a Large meal`,
    ms: (name: string, nth: string) => `${name} yang ${nth} dah jadi set Besar`,
    zh: (name: string, nth: string) => `${nth}个${name}已改成大份套餐`,
  },
  changedGeneric: {
    en: (name: string) => `I've updated your ${name}`,
    ms: (name: string) => `${name} anda dah dikemas kini`,
    zh: (name: string) => `已更新您的${name}`,
  },
  drinkChanged: {
    en: (drink: string) => `Drinks changed to ${drink}`,
    ms: (drink: string) => `Air dah tukar ke ${drink}`,
    zh: (drink: string) => `饮料已换成${drink}`,
  },
  sideChanged: {
    en: (side: string) => `Side changed to ${side}`,
    ms: (side: string) => `Sampingan dah tukar ke ${side}`,
    zh: (side: string) => `小食已换成${side}`,
  },
  upsized: {
    en: () => 'Upsized to Large',
    ms: () => 'Dah upsize ke Besar',
    zh: () => '已升级大份',
  },
  keptMedium: {
    en: () => 'No problem, Medium it is.',
    ms: () => 'Okay, kekal Sederhana.',
    zh: () => '好的，保持中份。',
  },
  noProblem: {
    en: () => 'No problem! Anything else?',
    ms: () => 'Takpe! Ada apa-apa lagi?',
    zh: () => '没问题！还需要别的吗？',
  },
  madeMeal: {
    en: () => 'Made it a meal with fries and Coca-Cola. You can change the drink anytime.',
    ms: () => 'Dah jadi set dengan kentang dan Coca-Cola. Air boleh tukar bila-bila.',
    zh: () => '已改成套餐，配薯条和可乐。饮料随时可以换。',
  },
  friesInMeal: {
    en: () => 'The fries come with your meal. What would you like instead?',
    ms: () => 'Kentang tu sebahagian daripada set. Nak tukar ke apa?',
    zh: () => '薯条是套餐的一部分。您想换成什么？',
  },
  drinkInMeal: {
    en: () => 'That drink comes with your meal. Which drink would you prefer?',
    ms: () => 'Air tu sebahagian daripada set. Nak tukar ke air apa?',
    zh: () => '这杯饮料是套餐附带的。想换成哪种？',
  },
  whichItem: {
    en: () => 'Which item should I change?',
    ms: () => 'Item mana yang nak diubah?',
    zh: () => '要修改哪一项？',
  },
  cantApply: {
    en: () => "Hmm, I couldn't apply that to anything in your order. Here it is so you can check:",
    ms: () => 'Hmm, tak dapat ubah item dalam pesanan. Ni pesanan anda:',
    zh: () => '嗯，这个修改不适用于订单中的餐点。请看一下目前的订单：',
  },
  clearConfirm: {
    en: () => 'Clear everything in your current order?',
    ms: () => 'Kosongkan semua dalam pesanan sekarang?',
    zh: () => '要清空目前的订单吗？',
  },
  cleared: {
    en: () => "All cleared. Whenever you're ready, just tell me what you'd like.",
    ms: () => 'Dah dikosongkan. Bila-bila sedia, beritahu je nak apa.',
    zh: () => '已全部清除。准备好了随时告诉我。',
  },
  keptOrder: {
    en: () => 'Okay, keeping your order as it is.',
    ms: () => 'Okay, pesanan kekal macam biasa.',
    zh: () => '好的，订单保持不变。',
  },
  cancelConfirm: {
    en: (num: string) => `The kitchen hasn't started on order ${num} yet, so I can still cancel it. Cancel the whole order?`,
    ms: (num: string) => `Dapur belum mula masak pesanan ${num}, jadi masih boleh batal. Batalkan semua?`,
    zh: (num: string) => `厨房还没开始制作订单 ${num}，现在还能取消。要取消整张订单吗？`,
  },
  cancelled: {
    en: (num: string) => `Order ${num} has been cancelled and the kitchen has been told. You haven't been charged.`,
    ms: (num: string) => `Pesanan ${num} dah dibatalkan dan dapur dah dimaklumkan. Tiada caj dikenakan.`,
    zh: (num: string) => `订单 ${num} 已取消，厨房也已收到通知。不会向您收费。`,
  },
  cannotCancel: {
    en: (num: string) => `I'm sorry — the kitchen has already started preparing order ${num}, so I can't cancel it from here. I can call a crew member to help you.`,
    ms: (num: string) => `Maaf ya — dapur dah mula sediakan pesanan ${num}, jadi saya tak boleh batalkan dari sini. Saya boleh panggilkan kru untuk bantu.`,
    zh: (num: string) => `很抱歉，厨房已经开始制作订单 ${num}，我这里无法取消。我可以帮您叫工作人员。`,
  },
  cannotCancelReady: {
    en: (num: string) => `Order ${num} is already ready and on its way to you, so it can't be cancelled. A crew member can help if something's wrong.`,
    ms: (num: string) => `Pesanan ${num} dah siap dan sedang dibawa, jadi tak boleh batal. Kru boleh bantu kalau ada masalah.`,
    zh: (num: string) => `订单 ${num} 已经做好，正送过来，无法取消。如有问题，工作人员可以协助。`,
  },
  tooLateToEdit: {
    en: (num: string) => `The kitchen has already started on order ${num}, so I can't change it anymore. I can call a crew member, or start a new order for anything extra.`,
    ms: (num: string) => `Pesanan ${num} dah mula dimasak, jadi tak boleh ubah lagi. Saya boleh panggil kru, atau buka pesanan baru untuk tambahan.`,
    zh: (num: string) => `订单 ${num} 已在制作中，无法再修改。我可以帮您叫工作人员，或为追加的餐点另开新订单。`,
  },
  whichToCancel: {
    en: (num: string) => `Do you want to clear the items you're adding now, or cancel order ${num} that's already with the kitchen?`,
    ms: (num: string) => `Nak kosongkan item yang baru ditambah, atau batalkan pesanan ${num} yang dah dihantar ke dapur?`,
    zh: (num: string) => `您是要清除正在添加的餐点，还是取消已送到厨房的订单 ${num}？`,
  },
  review: {
    en: (n: number, total: string) => `Here's your order — ${n} item${n === 1 ? '' : 's'}, ${total} in total. Everything look right?`,
    ms: (n: number, total: string) => `Ni pesanan anda — ${n} item, jumlah ${total}. Semua betul?`,
    zh: (n: number, total: string) => `这是您的订单 — 共 ${n} 件，总计 ${total}。都对吗？`,
  },
  checkout: {
    en: (total: string) => `Perfect. Please check your order below — ${total} in total — then tap “Send to kitchen”. You can pay at the counter or when your food arrives.`,
    ms: (total: string) => `Baik. Sila semak pesanan di bawah — jumlah ${total} — kemudian tekan “Hantar ke dapur”. Bayar di kaunter atau bila makanan sampai.`,
    zh: (total: string) => `好的。请确认以下订单（总计 ${total}），然后点“送去厨房”。可在柜台或餐点送到时付款。`,
  },
  sent: {
    en: (num: string, eta: number) => `Your order is in! Your number is ${num}. The kitchen usually takes about ${eta} minutes — I'll let you know as soon as it's ready.`,
    ms: (num: string, eta: number) => `Pesanan dah masuk! Nombor anda ${num}. Biasanya dalam ${eta} minit — saya akan beritahu bila siap.`,
    zh: (num: string, eta: number) => `订单已送出！您的号码是 ${num}。厨房大约需要 ${eta} 分钟，好了我会马上通知您。`,
  },
  amendSent: {
    en: (num: string) => `Updated! The kitchen can see the changes on order ${num}.`,
    ms: (num: string) => `Dah dikemas kini! Dapur boleh nampak perubahan pada pesanan ${num}.`,
    zh: (num: string) => `已更新！厨房已看到订单 ${num} 的修改。`,
  },
  amendRejected: {
    en: (num: string) => `Ah, sorry — the kitchen just started on order ${num}, so the change didn't go through. Your original order is still being prepared.`,
    ms: (num: string) => `Alamak, maaf — dapur baru je mula masak pesanan ${num}, jadi perubahan tak dapat dibuat. Pesanan asal sedang disediakan.`,
    zh: (num: string) => `抱歉，厨房刚开始制作订单 ${num}，修改没有成功。原订单正在制作中。`,
  },
  editIntro: {
    en: (num: string) => `Order ${num} hasn't been started yet, so I can still change it.`,
    ms: (num: string) => `Pesanan ${num} belum dimasak, jadi masih boleh ubah.`,
    zh: (num: string) => `订单 ${num} 还没开始制作，还可以修改。`,
  },
  statusNew: {
    en: (num: string) => `Order ${num} is with the kitchen and will be started in a moment.`,
    ms: (num: string) => `Pesanan ${num} dah sampai dapur dan akan dimasak sekejap lagi.`,
    zh: (num: string) => `订单 ${num} 已送达厨房，马上开始制作。`,
  },
  statusPreparing: {
    en: (num: string) => `Good news — order ${num} is being prepared right now.`,
    ms: (num: string) => `Pesanan ${num} sedang dimasak sekarang.`,
    zh: (num: string) => `订单 ${num} 正在制作中。`,
  },
  statusReady: {
    en: (num: string) => `Order ${num} is ready! A crew member is bringing it to your table now.`,
    ms: (num: string) => `Pesanan ${num} dah siap! Kru sedang bawa ke meja anda.`,
    zh: (num: string) => `订单 ${num} 好了！工作人员正送到您的桌子。`,
  },
  statusServed: {
    en: () => 'Enjoy your meal! If you need anything else, just ask.',
    ms: () => 'Selamat menjamu selera! Perlu apa-apa lagi, tanya je.',
    zh: () => '请慢用！需要什么随时告诉我。',
  },
  statusCancelled: {
    en: (num: string) => `Order ${num} was cancelled.`,
    ms: (num: string) => `Pesanan ${num} telah dibatalkan.`,
    zh: (num: string) => `订单 ${num} 已取消。`,
  },
  noOrders: {
    en: () => "You haven't sent an order yet. What would you like?",
    ms: () => 'Anda belum hantar pesanan lagi. Nak makan apa?',
    zh: () => '您还没有下单。想吃点什么？',
  },
  staffCalled: {
    en: () => "I've called a crew member — they'll be at your table shortly.",
    ms: () => 'Saya dah panggil kru — mereka akan datang ke meja anda sekejap lagi.',
    zh: () => '已帮您叫工作人员，马上到您的桌子。',
  },
  staffComing: {
    en: () => 'A crew member has seen your request and is on the way.',
    ms: () => 'Kru dah nampak permintaan anda dan sedang dalam perjalanan.',
    zh: () => '工作人员已收到您的请求，正在过来。',
  },
  submitFailed: {
    en: () => "I couldn't reach the kitchen just now. Don't worry, your order is still here — tap “Try again”.",
    ms: () => 'Tak dapat hubungi dapur sekarang. Jangan risau, pesanan masih ada — tekan “Cuba lagi”.',
    zh: () => '暂时联系不到厨房。别担心，订单还在 — 请点“再试一次”。',
  },
  outOfStock: {
    en: (items: string) => `Sorry, we don't have enough left: ${items}. I haven't sent the order and nothing was charged. Shall I change it?`,
    ms: (items: string) => `Maaf, stok tak cukup: ${items}. Pesanan belum dihantar dan tiada caj. Nak tukar?`,
    zh: (items: string) => `抱歉，库存不够了：${items}。订单还没送出，也没有扣款。要换别的吗？`,
  },
  priceChanged: {
    en: (total: string) => `The restaurant just updated a price, so your total is now ${total}. Nothing was charged. Please check the order and confirm again.`,
    ms: (total: string) => `Restoran baru kemas kini harga, jadi jumlah anda sekarang ${total}. Tiada caj dibuat. Sila semak dan sahkan semula.`,
    zh: (total: string) => `餐厅刚更新了价格，您的总额现在是 ${total}。尚未扣款，请再确认一次订单。`,
  },
  aiFailed: {
    en: () => 'Sorry, I lost my connection for a moment.',
    ms: () => 'Maaf, sambungan saya terputus sekejap.',
    zh: () => '抱歉，连接刚刚中断了。',
  },
  addedByTap: {
    en: () => 'Added.',
    ms: () => 'Ditambah.',
    zh: () => '已加入。',
  },
} satisfies Record<string, Entry<Fn>>

export type ReplyKey = keyof typeof R

export function say<K extends ReplyKey>(lang: Lang, key: K, ...args: Parameters<(typeof R)[K]['en']>): string {
  const fn = R[key][lang] as (...a: unknown[]) => string
  return fn(...args)
}

// ───────── Choice labels ─────────
const C = {
  upsize: { en: 'Upsize to Large', ms: 'Upsize ke Besar', zh: '升级大份' },
  keepMedium: { en: 'Keep Medium', ms: 'Kekal Sederhana', zh: '保持中份' },
  makeMeal: { en: 'Make it a meal', ms: 'Jadikan set', zh: '改成套餐' },
  noThanks: { en: 'No, thanks', ms: 'Tak perlu', zh: '不用了' },
  swapCorn: { en: 'Swap to Corn Cup (+RM0.50)', ms: 'Tukar ke Corn Cup (+RM0.50)', zh: '换成玉米杯 (+RM0.50)' },
  burgerOnly: { en: 'No side — burger & drink', ms: 'Tak nak sampingan', zh: '不要小食' },
  makeAlacarte: { en: 'Make them ala carte', ms: 'Jadikan ala carte', zh: '改成单点' },
  keepFries: { en: 'Keep the fries', ms: 'Kekalkan kentang', zh: '保留薯条' },
  yesClear: { en: 'Yes, clear it', ms: 'Ya, kosongkan', zh: '是的，清空' },
  keepOrder: { en: 'Keep my order', ms: 'Kekalkan pesanan', zh: '保留订单' },
  yesCancel: { en: 'Yes, cancel order', ms: 'Ya, batalkan', zh: '是的，取消订单' },
  noKeep: { en: 'No, keep it', ms: 'Tak, kekalkan', zh: '不，保留' },
  callStaff: { en: 'Call a crew member', ms: 'Panggil kru', zh: '叫工作人员' },
  neverMind: { en: 'Never mind', ms: 'Takpe', zh: '算了' },
  addInstead: { en: 'Yes, add that', ms: 'Ya, tambah', zh: '好，加这个' },
  addOne: { en: 'Add one', ms: 'Tambah satu', zh: '加一份' },
  clearDraft: { en: 'Clear the new items', ms: 'Kosongkan item baru', zh: '清除新加的' },
  cancelOrder: { en: 'Cancel order {num}', ms: 'Batal pesanan {num}', zh: '取消订单 {num}' },
  newOrder: { en: 'Start a new order', ms: 'Buka pesanan baru', zh: '另开新订单' },
} satisfies Record<string, Record<Lang, string>>

export function label(lang: Lang, key: keyof typeof C, vars: Record<string, string> = {}) {
  let s: string = C[key][lang]
  for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v)
  return s
}

// ───────── Quick-reply chips ─────────
const S = {
  under20: { en: ['Under RM20', "What can I get for under RM20?"], ms: ['Bawah RM20', 'Apa ada bawah RM20?'], zh: ['RM20以下', 'RM20以下有什么？'] },
  popular: { en: ["What's popular?", "What's popular?"], ms: ['Apa yang laris?', 'Apa yang paling laris?'], zh: ['人气推荐', '有什么推荐？'] },
  kids: { en: ['For my kids', 'Recommend something for my children'], ms: ['Untuk anak', 'Cadangkan untuk anak-anak'], zh: ['儿童餐', '推荐适合小孩的'] },
  drinks: { en: ['Drinks', 'What drinks do you have?'], ms: ['Minuman', 'Ada minuman apa?'], zh: ['饮料', '有什么饮料？'] },
  dessert: { en: ['Dessert', 'Any desserts?'], ms: ['Pencuci mulut', 'Ada pencuci mulut?'], zh: ['甜点', '有什么甜点？'] },
  review: { en: ['Review my order', 'Show my order'], ms: ['Semak pesanan', 'Tengok pesanan saya'], zh: ['查看订单', '看看我的订单'] },
  done: { en: ["That's all", "That's all"], ms: ['Itu je', 'Itu je'], zh: ['就这些', '就这些'] },
  status: { en: ['Where’s my food?', 'Where is my food?'], ms: ['Dah siap ke?', 'Pesanan dah siap ke?'], zh: ['好了吗？', '我的餐好了吗？'] },
  staff: { en: ['Call staff', 'Call a staff member'], ms: ['Panggil kru', 'Tolong panggil staff'], zh: ['叫服务员', '帮我叫服务员'] },
  more: { en: ['Order more', "What's popular?"], ms: ['Order lagi', 'Apa yang laris?'], zh: ['再点一些', '有什么推荐？'] },
  spicy: { en: ['Something spicy', "What's spicy?"], ms: ['Yang pedas', 'Apa yang pedas?'], zh: ['辣的', '有什么辣的？'] },
  deals: { en: ['Deals', 'Any deals today?'], ms: ['Promosi', 'Ada promosi?'], zh: ['优惠', '今天有什么优惠？'] },
} satisfies Record<string, Record<Lang, [string, string]>>

export function chips(lang: Lang, keys: (keyof typeof S)[]): Suggestion[] {
  return keys.map((k) => ({ label: S[k][lang][0], say: S[k][lang][1] }))
}

/** The way back to food after an off-topic message. */
export const menuChips = (lang: Lang) => chips(lang, ['popular', 'under20', 'kids', 'drinks', 'deals'])

const ORD: Record<Lang, string[]> = {
  en: ['', 'first', 'second', 'third', 'fourth', 'fifth'],
  ms: ['', 'pertama', 'kedua', 'ketiga', 'keempat', 'kelima'],
  zh: ['', '第一', '第二', '第三', '第四', '第五'],
}
export const ordinalWord = (lang: Lang, n: number) => ORD[lang][n] ?? `#${n}`

const AND: Record<Lang, string> = { en: ' and ', ms: ' dan ', zh: '，' }
export function joinList(lang: Lang, items: string[]) {
  if (items.length <= 1) return items.join('')
  if (lang === 'zh') return items.join('，')
  return items.slice(0, -1).join(', ') + AND[lang] + items[items.length - 1]
}

/** Short "why this" notes shown on recommendation cards. */
const N = {
  bestseller: { en: 'Most ordered', ms: 'Paling laris', zh: '最多人点' },
  toy: { en: 'Comes with a toy', ms: 'Ada mainan', zh: '附送玩具' },
  mild: { en: 'Not spicy', ms: 'Tak pedas', zh: '不辣' },
  spicy: { en: 'Very spicy', ms: 'Pedas berapi', zh: '超辣' },
  local: { en: 'Local favourite', ms: 'Kegemaran tempatan', zh: '本地人最爱' },
  light: { en: 'Lighter choice', ms: 'Lebih ringan', zh: '较清淡' },
  value: { en: 'Great value', ms: 'Berbaloi', zh: '超值' },
  share: { en: 'For 3–4 people', ms: 'Untuk 3–4 orang', zh: '适合3–4人' },
  fullMeal: { en: 'Full meal', ms: 'Set lengkap', zh: '完整套餐' },
} satisfies Record<string, Record<Lang, string>>

export const note = (lang: Lang, key: keyof typeof N) => N[key][lang]

/** "2× Big Mac (only 1 left)" style list for stock messages. */
export function stockList(lang: Lang, items: { name: string; left: number }[]): string {
  const left = (n: number) => (lang === 'ms' ? `tinggal ${n}` : lang === 'zh' ? `只剩 ${n} 份` : `only ${n} left`)
  const out = lang === 'ms' ? 'habis' : lang === 'zh' ? '已售完' : 'sold out'
  return joinList(lang, items.map((i) => `${i.name} (${i.left > 0 ? left(i.left) : out})`))
}
