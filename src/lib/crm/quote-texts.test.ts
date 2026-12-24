import assert from "node:assert/strict";
import { test } from "node:test";

import { quoteFollowupText, quoteOptionAddedText, quoteReadyText, quoteUpdatedText } from "./quote-texts.ts";

const US = "Raleigh Concrete Group";
const LINK = "https://raleighconcrete.net/q/abc";

test("the quote texts, word for word", () => {
  assert.equal(quoteReadyText(US, LINK, 30), `Hey, it's Raleigh Concrete Group. Your quote is ready:\n${LINK}\n\nIt's good for 30 days. Let me know if you have any questions.`);
  assert.equal(quoteUpdatedText(US, LINK), `Hey, it's Raleigh Concrete Group. I updated your quote. It's the same link:\n${LINK}\n\nDoes everything look right?`);
  assert.equal(quoteOptionAddedText(US, LINK), `Hey, it's Raleigh Concrete Group. I added another option to your quote:\n${LINK}\n\nWhich one works better for you?`);
  assert.equal(quoteFollowupText(US, false), "Hey, it's Raleigh Concrete Group. Did the quote come through okay?");
  assert.equal(quoteFollowupText(US, true), "Hey, it's Raleigh Concrete Group. Did you have any questions about the quote?");
});
