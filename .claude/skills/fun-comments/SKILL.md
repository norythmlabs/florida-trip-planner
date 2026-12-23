---
name: fun-comments
description: Comment code in detail, with a bit of humour. Use every time you write or change code in this project, in any language (JavaScript, HTML, CSS, YAML, scripts, tests), even when the user does not mention comments. Load it before writing the first line.
---

# Fun, detailed comments

The user wants code in this project to be heavily commented and enjoyable to read. Someone who doesn't know the code should be able to follow it from the comments alone, and smile now and then.

## What to comment

- **Each file:** open with a short introduction: what it does, who uses it, and anything surprising.
- **Each function:** what it does, its inputs, what it returns, and what happens in the odd cases.
- **Each logical step inside a function:** what is happening and, above all, why it is done this way.
- **Rules, limits and magic numbers:** where they come from and what breaks if they change.
- **Workarounds and traps:** what goes wrong without them.

Being detailed means explaining more, not repeating the code. `// add 1 to i` helps nobody; `// skip the arrival day: everyone is jet-lagged` does.

## Humour

- Aim for about one joke per function or section. Not every line needs one.
- Put the explanation first and the joke second. The comment must still make sense with the joke removed.
- Good material: Florida, alligators, road trips, queues, sunburn, and the code's own quirks.
- Keep it kind and suitable for children. Never joke about real people.
- Play it straight for security, secrets, data loss and error handling, where a misread comment could do harm. Also keep jokes out of error messages and other text shown to users, unless asked.

Example:

```js
/**
 * Work out the driving time for a day trip: hotel -> each stop -> hotel.
 *
 * @param {string} base   Hotel area where the day starts and ends.
 * @param {string[]} stops Places to visit, in order. An empty list means 0 minutes.
 * @returns {number} Total minutes at the wheel, not counting "are we there yet?".
 */
function loopTime(base, stops) {
  let at = base;
  let total = 0;
  // Adding the hotel as a final stop makes the drive home count too.
  // Leaving the family in the Everglades would save time, but the alligators complained.
  for (const stop of [...stops, base]) {
    total += times[at][stop];
    at = stop;
  }
  return total;
}
```

## Limits

- **Comments must be true.** When you change code, update the comments around it.
- **This repository is public.** Never put names, ages, travel dates, keys or other private details in a comment.
- **Only where comments are allowed.** JSON has none, so never add them to `.json` files. Take care inside YAML `run:` blocks and template strings, where a comment can become part of the command or the output.
- **Stay in scope.** Comment the code you write or change. Do not rewrite comments in the rest of the project unless asked.
- **Comments only.** This skill never changes names, logic or behaviour.
