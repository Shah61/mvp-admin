// Core domain types shared by the customer app, the AI layer and the kitchen.

export type Lang = 'en' | 'ms' | 'zh'
export const LANGS: Lang[] = ['en', 'ms', 'zh']

export type Localized = Record<Lang, string>

/** Category ids are created by the restaurant in the admin. */
export type CategoryId = string

export type Tag =
  | 'bestseller'
  | 'spicy'
  | 'kids'
  | 'value'
  | 'new'
  | 'beef'
  | 'chicken'
  | 'fish'
  | 'breakfast'
  | 'light'
  | 'sharing'
  | 'sweet'
  | 'local'

/** Option that changes how an item is made (no lettuce, extra cheese, less ice…). */
export interface Modifier {
  id: string
  label: Localized
  /** Short uppercase label shown to the kitchen. */
  kitchen: string
  price?: number
  kind: 'remove' | 'extra' | 'drink'
  sort?: number
  active?: boolean
}

export interface MealConfig {
  /** Price of the Medium meal (burger + side + drink). */
  price: number
  /** Upcharge to go Large. Omit when the meal has no Large size. */
  largeUpcharge?: number
  drinkChoices: string[]
  sideChoices: string[]
  defaultDrink: string
  defaultSide: string
  /** The product can only be ordered as a meal (e.g. Happy Meal). */
  only?: boolean
  /** Word used for this kind of meal ("Meal", "Happy Meal", "Breakfast Meal"). */
  label?: string
}

export interface Product {
  id: string
  name: string
  /** Optional native-script name, shown as a subtitle in that language. */
  localName?: Partial<Record<Lang, string>>
  category: CategoryId
  image: string
  /** Ala carte price (or Medium for sized items). */
  price: number
  /** Sized items (fries, drinks). */
  sizes?: { M: number; L: number }
  meal?: MealConfig
  /** Flavour variants such as Regular / Spicy. */
  flavours?: { id: string; label: Localized }[]
  desc: Localized
  tags: Tag[]
  /** Modifier ids allowed on this product. */
  modifiers?: string[]
  /** Words customers use for this item in any language. Lowercase. */
  aliases: string[]
  kcal?: number
  /** Derived: status is sold_out, or tracked stock reached 0. */
  soldOut?: boolean
  /** Set by the restaurant: available, unavailable (hidden from guests) or sold out. */
  status?: ProductStatus
  /** Portions left when stock is tracked; null or undefined means not tracked. */
  stock?: number | null
  /** Derived: unavailable or archived, so guests and the AI never see it. */
  hidden?: boolean
  /** Deleted in the admin; kept so old orders still show its name. */
  archived?: boolean
  /** Extra charge when this item is picked as a meal's drink or side. */
  mealUpcharge?: number
  sort?: number
  /** Contents of a promo bundle, for display. */
  bundle?: string[]
  /** Price before promo, to show savings. */
  wasPrice?: number
}

export type ProductStatus = 'available' | 'unavailable' | 'sold_out'

/** Line icons a category can show (drawn by each app; no emoji anywhere). */
export const CATEGORY_ICONS = ['general', 'deals', 'burger', 'chicken', 'kids', 'breakfast', 'sides', 'dessert', 'drink', 'coffee', 'rice', 'salad', 'sandwich', 'pizza', 'fish', 'bakery'] as const
export type CategoryIconKey = (typeof CATEGORY_ICONS)[number]

export interface Category {
  id: CategoryId
  label: Localized
  icon: CategoryIconKey
  sort?: number
  active?: boolean
}

export interface Restaurant {
  name: string
  branch: string
  /** Minutes the kitchen usually needs. */
  baseEtaMinutes: number
}

/** Everything the guest app, kitchen and AI need about the menu, as served by the backend. */
export interface CatalogData {
  version: number
  restaurant: Restaurant
  categories: Category[]
  modifiers: Modifier[]
  products: Product[]
  deals: Deal[]
}

export type LineMode = 'alacarte' | 'meal'
export type Size = 'M' | 'L'

/** One line on the customer's order (a cart line or a submitted order line). */
export interface LineItem {
  id: string
  productId: string
  qty: number
  mode: LineMode
  /** Meal size, or size of a sized item (fries / drink). */
  size?: Size
  drinkId?: string
  sideId?: string
  flavour?: string
  modifiers: string[]
  note?: string
  /** Price per unit when the order was placed (set by the server on submitted orders only). */
  unitPrice?: number
}

/**
 * A deal any vendor can describe in data: a price for a set of picks.
 * Fixed bundle: slots with one item each. Mix & match: { pick: 2, from: [...] }.
 * Meal: main + one side + one drink. Buy 1 free 1: { pick: 2, from: [X] } at X's price.
 */
export interface DealSlot {
  pick: number
  /** Product ids that can fill this slot. */
  from: string[]
  /** How the item must be ordered. Default 'alacarte'. */
  mode?: LineMode
  /** Required size for sized items or meals. Default: any. */
  size?: Size
  /** Extra charge when a given product fills the slot (premium drink in a meal). */
  upcharge?: Record<string, number>
}

export interface Deal {
  id: string
  name: string
  price: number
  slots: DealSlot[]
  /** Product id whose photo represents the deal. */
  image: string
  /** Made-up demo deal, not a real promotion. */
  demo?: boolean
  active?: boolean
  sort?: number
}

/** A deal the guest said yes to, tied to the cart lines it covers. */
export interface AppliedDeal {
  dealId: string
  lineIds: string[]
}
