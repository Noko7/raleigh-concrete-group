// The customer's quote texts: the quote, a changed quote, an added option, and the one follow-up. Pure, so the exact
// wording is tested (quote-texts.test.ts). Short and plain, full words, no name and no price; the follow-ups are a
// question with no link, because the quote is already in the thread and a question gets answered.

const hey = (business: string) => `Hey, it's ${business}.`;

export const quoteReadyText = (business: string, link: string, days: number) =>
  `${hey(business)} Your quote is ready:\n${link}\n\nIt's good for ${days} days. Let me know if you have any questions.`;

export const quoteUpdatedText = (business: string, link: string) =>
  `${hey(business)} I updated your quote. It's the same link:\n${link}\n\nDoes everything look right?`;

export const quoteOptionAddedText = (business: string, link: string) =>
  `${hey(business)} I added another option to your quote:\n${link}\n\nWhich one works better for you?`;

export const quoteFollowupText = (business: string, opened: boolean) =>
  `${hey(business)} ${opened ? "Did you have any questions about the quote?" : "Did the quote come through okay?"}`;
