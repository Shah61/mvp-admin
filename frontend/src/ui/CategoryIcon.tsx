import { BadgePercent, Coffee, Croissant, CupSoda, Drumstick, EggFried, Fish, Hamburger, IceCreamCone, Pizza, Popcorn, Salad, Sandwich, Smile, Soup, UtensilsCrossed, type LucideIcon } from 'lucide-react'
import { CATEGORY_ICONS, type CategoryIconKey } from '../shared/data/types'

const ICONS: Record<CategoryIconKey, LucideIcon> = {
  general: UtensilsCrossed,
  deals: BadgePercent,
  burger: Hamburger,
  chicken: Drumstick,
  kids: Smile,
  breakfast: EggFried,
  sides: Popcorn,
  dessert: IceCreamCone,
  drink: CupSoda,
  coffee: Coffee,
  rice: Soup,
  salad: Salad,
  sandwich: Sandwich,
  pizza: Pizza,
  fish: Fish,
  bakery: Croissant,
}

/** A category's line icon. Unknown keys fall back to a plain knife-and-fork. */
export function CategoryIcon({ icon, className, strokeWidth = 2 }: { icon?: string; className?: string; strokeWidth?: number }) {
  const Icon = ICONS[icon as CategoryIconKey] ?? UtensilsCrossed
  return <Icon aria-hidden className={className} strokeWidth={strokeWidth} />
}

const NAMES: Record<CategoryIconKey, string> = {
  general: 'General',
  deals: 'Deals',
  burger: 'Burgers',
  chicken: 'Chicken',
  kids: 'Kids',
  breakfast: 'Breakfast',
  sides: 'Sides',
  dessert: 'Desserts',
  drink: 'Drinks',
  coffee: 'Coffee',
  rice: 'Rice & bowls',
  salad: 'Salads',
  sandwich: 'Sandwiches',
  pizza: 'Pizza',
  fish: 'Fish',
  bakery: 'Bakery',
}

/** A grid of the icons a category can use, for the category editor. */
export function IconPicker({ value, onChange }: { value: string; onChange: (icon: CategoryIconKey) => void }) {
  return (
    <div role="radiogroup" aria-label="Icon" className="grid grid-cols-8 gap-1.5">
      {CATEGORY_ICONS.map((key) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          aria-label={NAMES[key]}
          title={NAMES[key]}
          onClick={() => onChange(key)}
          className={
            'grid aspect-square place-items-center rounded-xl border transition ' +
            (value === key ? 'border-ink bg-ink text-gold' : 'border-line bg-paper text-ink-2 hover:border-ink/30 hover:text-ink')
          }
        >
          <CategoryIcon icon={key} className="size-[18px]" />
        </button>
      ))}
    </div>
  )
}
