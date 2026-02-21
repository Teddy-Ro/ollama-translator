export function buildPrompt(
  srcName: string,
  srcCode: string,
  tgtName: string,
  tgtCode: string,
  text: string
): string {
  return (
    `You are a professional ${srcName} (${srcCode}) to ${tgtName} (${tgtCode}) translator. ` +
    `Your goal is to accurately convey the meaning and nuances of the original ${srcName} text ` +
    `while adhering to ${tgtName} grammar, vocabulary, and cultural sensitivities.\n` +
    `Produce only the ${tgtName} translation, without any additional explanations or commentary. ` +
    `Please translate the following ${srcName} text into ${tgtName}:\n\n\n` +
    text
  );
}