# Usage limits

An admin can limit how much each member uses, per month and per time window. Usage is measured in dollars, worked out from the prices set on each model. A model without a price is free and never counts, which is the default for local models.

## See your usage

Open **Usage** from your profile menu, or press the ring beside the model name in a chat. Each limit shows:

- How much you have used and how much is left
- When it resets
- A white marker for how far through the time you are. When the bar is past the marker, you are using faster than the time passes
- When you would run out at your current pace, if that is before the reset

**Current session** is a time window, 5 hours unless your admin changed it. It starts with your first message and resets when the time is up. **This month** resets on the first day of the month.

Chat titles and conversation summaries count too, when the model that writes them has a price.

## When you reach a limit

A reply that reaches a limit is not cut off. The assistant gets a short last turn to finish its point, say what is left and tell you when your usage resets. Press **Continue** afterwards to carry on.

Until the reset you can keep using free models. If your admin chose a model for this, your chat switches to it, and back again after the reset.

## Multipliers and free resets

While a multiplier is on, your usage counts for less. At 2x, a message counts half. A free reset sets your limits back to zero once, whenever you choose, until it expires. Both appear at the top of the Usage page.

## For admins

Everything is under **Admin Panel → Quotas**.

| Setting | What it does |
| --- | --- |
| **Member cap** and **Admin cap** | The monthly limit in dollars. A cap set for one person under **Users** wins. Zero means no limit |
| **Member window limit** and **Admin window limit** | The limit for one time window. Zero, the default, switches windows off |
| **Window length** | From 15 minutes to 30 days |
| **Enforce the limits** | Off, members only see a warning. Admins are never blocked |
| **Model after the limit** | The free model that chats switch to |
| **Usage multiplier** | How much further usage goes, for which limits, until when, and the title and message members see |
| **Usage resets** | **Reset everyone** sets every member back to zero at once. **Give everyone a reset** lets each member use one when they choose |

Set prices under **Models** first, because a model without a price is free. Resets take effect immediately and the rest when you publish. A reset never deletes usage history, and both kinds are recorded in the Event log.

Replies are sized to end within the limit. They can go slightly past it with a provider that only reports token counts after a reply. If titles use a noticeable share of a small cap, choose a free **Dedicated model** under **Chat titles**.