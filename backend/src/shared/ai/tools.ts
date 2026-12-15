// Function declarations in Gemini's format (OpenAPI subset). These are the
// only ways the model can affect the UI — the same set the mock agent emits.
// Pass as: tools: [{ functionDeclarations: TOOL_DECLARATIONS }]

const S = (description: string) => ({ type: 'STRING', description })
const N = (description: string) => ({ type: 'INTEGER', description })
const NUM = (description: string) => ({ type: 'NUMBER', description })

const itemProps = {
  productId: S('Product id from the menu catalogue, e.g. "spicy-chicken-mcdeluxe".'),
  quantity: N('How many units. Default 1.'),
  mode: { type: 'STRING', enum: ['alacarte', 'meal'], description: 'Ala carte or meal (adds side + drink).' },
  size: { type: 'STRING', enum: ['M', 'L'], description: 'Meal size, or size of fries/drinks.' },
  drinkId: S('Meal drink product id, only when mode is meal.'),
  sideId: S('Meal side product id, only when mode is meal.'),
  flavour: S('Flavour id when the product has flavours (e.g. "spicy").'),
  modifiers: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Modifier ids such as "no-lettuce", "less-ice".' },
  note: S('Free-text request for this item.'),
  lineId: S('Optional id to give the new line so later calls can reference it.'),
  saidWords: S("Copy the guest's own words that chose mode (meal/set/ala carte), size or flavour, exactly as they typed them. Omit if they didn't say; never fill mode, size or flavour yourself."),
}

const patchProps = {
  mode: itemProps.mode,
  size: itemProps.size,
  drinkId: itemProps.drinkId,
  sideId: itemProps.sideId,
  flavour: itemProps.flavour,
  addModifiers: { type: 'ARRAY', items: { type: 'STRING' } },
  removeModifiers: { type: 'ARRAY', items: { type: 'STRING' } },
  quantity: N('New quantity. 0 removes the line.'),
  note: S('Replace the item note.'),
}

const choiceSchema = {
  type: 'OBJECT',
  properties: {
    label: S('Short button label in the customer’s language.'),
    tone: { type: 'STRING', enum: ['primary', 'neutral', 'danger'] },
    say: S('Text sent as the customer’s message when tapped.'),
    decline: { type: 'BOOLEAN', description: 'True for the "no thanks" option.' },
  },
  required: ['label'],
}

export const TOOL_DECLARATIONS = [
  {
    name: 'add_to_order',
    description: 'Add an item to the customer’s current order. Call once per distinct configuration (split units that have different customisations).',
    parameters: { type: 'OBJECT', properties: itemProps, required: ['productId'] },
  },
  {
    name: 'ask_item',
    description: 'Use instead of add_to_order when the guest did not say: ala carte or meal (items that have a meal), side and drink for a meal, or a size for fries/drinks. Pass everything they DID say. Shows buttons with prices; tapping adds the item. If nothing is missing it is added directly.',
    parameters: { type: 'OBJECT', properties: itemProps, required: ['productId'] },
  },
  {
    name: 'update_order_item',
    description: 'Change an existing order line. Use `units` to change only some units of a line (e.g. "make the second burger large" on a line with quantity 2 → units: 1). To change how many the guest wants ("only one", "make it 3"), set patch.quantity to the new total and leave out units.',
    parameters: {
      type: 'OBJECT',
      properties: { lineId: S('Line id from the current order.'), units: N('Only change this many units.'), patch: { type: 'OBJECT', properties: patchProps } },
      required: ['lineId', 'patch'],
    },
  },
  {
    name: 'remove_from_order',
    description: 'Remove a line (or some units of it) from the current order.',
    parameters: { type: 'OBJECT', properties: { lineId: S('Line id.'), quantity: N('Units to remove; omit for all.') }, required: ['lineId'] },
  },
  {
    name: 'ask_which',
    description:
      'Ask which item the guest means when their words, read with the whole chat, still fit more than one line in CURRENT ORDER ("that one", "it", "the drink", "the other one", "yang tu", "那个"). Not when the chat already settles it (whose item is whose, the item just talked about, the only line the change fits). Shows one button per line. Change nothing else in the same turn; make the change after they answer.',
    parameters: {
      type: 'OBJECT',
      properties: {
        question: S('One short question in the guest’s language, e.g. "Which one, the Big Mac set or the McChicken set?"'),
        lineIds: { type: 'ARRAY', items: { type: 'STRING' }, description: 'lineIds from CURRENT ORDER that could be meant.' },
      },
      required: ['question', 'lineIds'],
    },
  },
  {
    name: 'undo_last_change',
    description:
      'Put the order back exactly as it was before the change your last reply made (code keeps the copy). Only when your last reply changed the order and the guest now takes that change back ("undo", "cancel that", "never mind", "tak jadi", "算了"), or first thing when you changed the wrong item. Never for a question, and never after a reply that only asked something.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'suggest_plan',
    description:
      'Price a whole suggestion before you present it: a meal plan for a group, the most for a budget, or one option of a comparison. Code prices every item, checks stock and the budget, and shows one card with the real total and an Add button. Nothing is added until the guest taps it or says yes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        items: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: { productId: itemProps.productId, quantity: itemProps.quantity, mode: itemProps.mode, size: itemProps.size, drinkId: itemProps.drinkId, sideId: itemProps.sideId, flavour: itemProps.flavour },
            required: ['productId'],
          },
        },
        budget: NUM('The guest’s budget in RM, if they gave one.'),
        people: NUM('How many people the plan feeds, if they said.'),
        drinks: { type: 'BOOLEAN', description: 'True when the guest wants drinks included (a drink for each person).' },
      },
      required: ['items'],
    },
  },
  {
    name: 'clear_order',
    description: 'Empty the whole current (unpaid) order, only when the guest asks to remove everything or start over. Not for "never mind" or "cancel that" about one request.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'show_menu',
    description:
      'Show the whole menu: every dish on sale right now, grouped by category, with photos and live prices. Use it whenever the guest asks for the menu, the full menu, everything you have, or a whole category. Pass category to open that section first.',
    parameters: { type: 'OBJECT', properties: { category: S('Optional category id from the menu, e.g. "burgers" or "drinks".') } },
  },
  {
    name: 'show_products',
    description: 'Show product cards (photo, name, price) when the guest asks for ideas or options. Display only: to order, call add_to_order.',
    parameters: {
      type: 'OBJECT',
      properties: {
        productIds: { type: 'ARRAY', items: { type: 'STRING' } },
        layout: { type: 'STRING', enum: ['carousel', 'grid', 'hero'] },
        title: S('Optional small heading above the cards.'),
      },
      required: ['productIds'],
    },
  },
  {
    name: 'show_choices',
    description: 'Show large tap-able answer buttons for a question you just asked (e.g. upsize? / cancel?).',
    parameters: { type: 'OBJECT', properties: { options: { type: 'ARRAY', items: choiceSchema } }, required: ['options'] },
  },
  { name: 'show_order_review', description: 'Show the order summary with Yes / No buttons when the guest seems finished.', parameters: { type: 'OBJECT', properties: {} } },
  {
    name: 'submit_order',
    description: 'The guest confirmed the reviewed order: open the payment card. The kitchen gets the order after payment. Only after show_order_review and a clear go-ahead in the latest message.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'offer_deal',
    description: 'Offer a cheaper deal for items already in the order. Use a dealId from DEALS THAT FIT. Shows a card with the checked saving and Yes / No. Never switch items to a deal yourself.',
    parameters: { type: 'OBJECT', properties: { dealId: S('Deal id from DEALS THAT FIT.') }, required: ['dealId'] },
  },
  {
    name: 'accept_deal',
    description: 'The guest said yes in words to a deal card that is showing. Applies the deal.',
    parameters: { type: 'OBJECT', properties: { dealId: S('Deal id of the card shown.') }, required: ['dealId'] },
  },
  {
    name: 'show_order_status',
    description: 'Show the live status tracker for a submitted order.',
    parameters: { type: 'OBJECT', properties: { orderId: S('Submitted order id.') } },
  },
  {
    name: 'edit_submitted_order',
    description: 'Load a submitted order that the kitchen has NOT started (status "new") so it can be modified. Call before update/remove calls on it.',
    parameters: { type: 'OBJECT', properties: { orderId: S('Order id.') }, required: ['orderId'] },
  },
  {
    name: 'cancel_submitted_order',
    description: 'Cancel a submitted order. Only possible while status is "new", and only after the customer confirms.',
    parameters: { type: 'OBJECT', properties: { orderId: S('Order id.') }, required: ['orderId'] },
  },
  {
    name: 'redirect_to_menu',
    description: 'Only for a message with nothing to do with eating or ordering here (see SCOPE). Never for questions about food, allergies, halal, paying, the order or its status: answer those. Shows menu buttons under your one short sentence; never answer the off-topic request itself.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'call_staff',
    description: 'Ask a human crew member to come to the table.',
    parameters: { type: 'OBJECT', properties: { reason: S('Short reason for the crew.') } },
  },
] as const

type Schema = { type?: string; properties?: Record<string, Schema>; items?: Schema; [k: string]: unknown }

/** Gemini's OpenAPI subset uses upper-case types; JSON Schema (OpenAI / OpenRouter) wants lower-case. */
function toJsonSchema(s: Schema): Schema {
  const out: Schema = { ...s }
  if (typeof s.type === 'string') out.type = s.type.toLowerCase()
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)]))
  if (s.items) out.items = toJsonSchema(s.items)
  return out
}

/** Tools the LLM gets: food ordering only (no crew calls). Paid orders are final. */
const LLM_TOOLS = new Set(['add_to_order', 'ask_item', 'update_order_item', 'remove_from_order', 'ask_which', 'undo_last_change', 'suggest_plan', 'clear_order', 'show_products', 'show_menu', 'show_order_review', 'submit_order', 'offer_deal', 'accept_deal', 'show_order_status', 'redirect_to_menu'])

/** The same tools in the OpenAI function-calling format used by OpenRouter. */
export const OPENAI_TOOLS = TOOL_DECLARATIONS.filter((t) => LLM_TOOLS.has(t.name)).map((t) => ({
  type: 'function' as const,
  function: { name: t.name, description: t.description, parameters: toJsonSchema(t.parameters as Schema) },
}))
