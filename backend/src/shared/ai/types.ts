import type { AppliedDeal, Lang, LineItem, LineMode, Size } from '@/data/types'
import type { Order } from '@/services/orderTypes'

/**
 * The contract between the UI and any ordering "brain".
 *
 * An agent never touches UI state directly. It returns text plus a list of
 * tool calls; the orchestrator (src/store/chat.ts) executes them against the
 * cart / order service and renders the matching UI blocks. This mirrors
 * Gemini function calling 1:1, so the mock agent can be swapped for Gemini
 * without touching any component.
 */

export interface AddItemArgs {
  productId: string
  quantity?: number
  mode?: LineMode
  size?: Size
  drinkId?: string
  sideId?: string
  flavour?: string
  modifiers?: string[]
  note?: string
  /** Optional client-chosen id so later calls (e.g. an "Upsize?" button) can refer to the new line. */
  lineId?: string
}

export interface LinePatch {
  mode?: LineMode
  size?: Size
  drinkId?: string
  sideId?: string
  flavour?: string
  addModifiers?: string[]
  removeModifiers?: string[]
  quantity?: number
  note?: string
}

export interface ComboSuggestion {
  id: string
  title: string
  items: AddItemArgs[]
  total: number
  tag?: string
}

export interface ChoiceOption {
  id: string
  label: string
  tone?: 'primary' | 'neutral' | 'danger'
  /** Tool calls executed when tapped — deterministic, no extra model round-trip. */
  actions?: ToolCall[]
  /** Assistant reply shown after the actions run. */
  reply?: string
  /** Alternatively, send this text as if the customer typed it. */
  say?: string
  /** Treat as the "no / decline" answer when the customer types "no". */
  decline?: boolean
  /** After the tap, ask about this item next (meal side/drink) instead of adding it. */
  next?: AddItemArgs
  /** After the tap, ask "Is that all?". */
  then?: 'finish'
  /** After the tap, put the cursor in the message box. */
  focus?: boolean
}

export type ProductLayout = 'carousel' | 'grid' | 'hero'

export type ToolCall =
  | { name: 'add_to_order'; args: AddItemArgs }
  | { name: 'update_order_item'; args: { lineId: string; units?: number; patch: LinePatch } }
  | { name: 'remove_from_order'; args: { lineId: string; quantity?: number } }
  | { name: 'clear_order'; args: Record<string, never> }
  | { name: 'offer_deal'; args: { dealId: string } }
  | { name: 'accept_deal'; args: { dealId: string } }
  | {
      name: 'show_products'
      args: {
        productIds: string[]
        layout?: ProductLayout
        preset?: Partial<AddItemArgs>
        presets?: Record<string, Partial<AddItemArgs>>
        notes?: Record<string, string>
        title?: string
      }
    }
  | { name: 'show_menu'; args: { category?: string } }
  | { name: 'show_combos'; args: { combos: ComboSuggestion[]; title?: string } }
  | { name: 'show_choices'; args: { options: ChoiceOption[] } }
  | { name: 'show_order_review'; args: Record<string, never> }
  | { name: 'ask_item'; args: AddItemArgs }
  | { name: 'show_order_status'; args: { orderId?: string } }
  | { name: 'submit_order'; args: Record<string, never> }
  | { name: 'edit_submitted_order'; args: { orderId: string } }
  | { name: 'cancel_submitted_order'; args: { orderId: string } }
  | { name: 'call_staff'; args: { reason?: string } }
  | { name: 'select_option'; args: { optionId: string } }
  /** "Which one do you mean?": one button per order line that could be meant. Nothing changes until they answer. */
  | { name: 'ask_which'; args: { options: ChoiceOption[] } }
  /** Puts the order back exactly as it was before the AI's latest change. */
  | { name: 'undo_last_change'; args: Record<string, never> }

export interface OrderChange {
  kind: 'added' | 'removed' | 'changed'
  line: LineItem
  before?: LineItem
  /** Units affected. */
  qty: number
}

export type UIBlock =
  | {
      type: 'products'
      productIds: string[]
      layout: ProductLayout
      preset?: Partial<AddItemArgs>
      presets?: Record<string, Partial<AddItemArgs>>
      notes?: Record<string, string>
      title?: string
    }
  | { type: 'menu'; category?: string }
  | { type: 'combos'; combos: ComboSuggestion[]; title?: string }
  | { type: 'changes'; changes: OrderChange[]; total: number; count: number; editingOrderId?: string }
  | { type: 'choices'; options: ChoiceOption[]; selected?: string; title?: string }
  | {
      type: 'review'
      submittedOrderId?: string
      /** confirm: Yes/No · pay: payment step · declined: customer said no / changed */
      stage?: 'confirm' | 'pay' | 'declined'
    }
  /** A cheaper deal for items already ordered. Never applied without the guest's yes. */
  | { type: 'deal'; dealId: string; lineIds: string[]; saving: number; state: 'offer' | 'accepted' | 'declined' }
  | { type: 'tracker'; orderId: string }
  | { type: 'statusUpdate'; orderId: string; status: string }
  | { type: 'staff'; callId: string }
  | { type: 'error'; retryText?: string; retrySubmit?: boolean }

/** Tokens and cost of one real LLM reply (absent for the rule-based mock). */
export interface TokenUsage {
  input: number
  output: number
  /** Input tokens served from the provider's prompt cache. */
  cached?: number
  /** Hidden "thinking" tokens, billed as output. */
  reasoning?: number
  /** Charged amount in OpenRouter credits (USD); null when not reported. */
  cost: number | null
  model?: string
  /** OpenRouter provider that served the call. */
  provider?: string
  /** Model calls made for this one reply. */
  steps?: number
  /** Second-opinion checks for this reply (which item, undo, emptying the order): calls, time in ms, cost in USD. */
  checks?: { calls: number; ms: number; cost: number }
  /** Replies written again because they claimed a change that didn't happen. */
  rewrites?: { calls: number; ms: number; cost: number }
  /** Time the server spent on this reply, in ms. */
  ms?: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'event'
  text: string
  lang?: Lang
  blocks: UIBlock[]
  at: number
  source?: 'text' | 'tap'
  /** Quick replies offered after this message. */
  suggestions?: Suggestion[]
  usage?: TokenUsage
  /** The guest's message was not about food or their order; this reply only pointed back to the menu. */
  offTopic?: boolean
}

export interface Suggestion {
  label: string
  say: string
}

export interface AgentContext {
  /** Language the screen is currently in. */
  lang: Lang
  table: string
  /** Guest session, so the server can cap messages per table visit. */
  sessionId?: string
  cart: { lines: LineItem[]; editingOrderId?: string; total: number; deals?: AppliedDeal[]; declinedDeals?: string[]; openOffers?: string[] }
  /** This customer's submitted orders, newest first. */
  orders: Order[]
  /** Recent conversation, oldest first. */
  history: ChatMessage[]
  /** Customer confirmed the order; the payment card is open and unpaid. */
  awaitingPayment?: boolean
  /** Unanswered choice buttons on the latest assistant message. */
  pendingChoices?: ChoiceOption[]
  /** The order just before the AI's latest change, while the order is still as that change left it ("undo"). */
  undo?: { lines: LineItem[]; deals: AppliedDeal[] }
  now: number
}

export interface AgentInput {
  text: string
}

export interface AgentReply {
  /** Language the agent replied in (detected from the customer). */
  lang: Lang
  text: string
  toolCalls: ToolCall[]
  suggestions?: Suggestion[]
  usage?: TokenUsage
  /** Not about food or the order: the reply only points back to the menu. */
  offTopic?: boolean
}

export interface OrderingAgent {
  readonly name: string
  respond(input: AgentInput, ctx: AgentContext): Promise<AgentReply>
}
