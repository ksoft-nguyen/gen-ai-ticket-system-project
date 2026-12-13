const stopWords = new Set(
  (
    "a an and are as at be before can could do does for from how i in is it me my of on or " +
    "our should that the their them there these they this to was we were what when which who " +
    "why will with would you your after next please tell more about some check"
  ).split(" "),
);

export function knowledgeTerms(value: string): string[] {
  return [
    ...new Set(
      (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
        .filter((word) => word.length > 2 && !stopWords.has(word))
        .map((word) => {
          if (word.endsWith("ies")) return word.slice(0, -3) + "y";
          if (word.length > 4 && word.endsWith("s") && !word.endsWith("ss"))
            return word.slice(0, -1);
          return word;
        }),
    ),
  ];
}

export function knowledgeScore(query: string, content: string): number {
  const wanted = knowledgeTerms(query),
    body = new Set(knowledgeTerms(content)),
    title = new Set(
      knowledgeTerms(content.startsWith("#") ? content.split("\n")[0]! : ""),
    );
  return wanted.reduce(
    (score, word) =>
      score + Number(body.has(word)) + 2 * Number(title.has(word)),
    0,
  );
}
