import { isFields, parseJSON, strings } from "@/lib/core/json";

export interface Question {
  question: string;
  options: string[];
  multiple?: boolean;
}

const QUESTION_LIMITS = { questions: 4, options: 6, questionLength: 200, optionLength: 80 } as const;

const QUESTIONS_BLOCK = /<questions>([\s\S]*?)<\/questions>/g;
const OPEN_BLOCK = /<questions(?:>\s*(?:[[{][\s\S]*)?)?$/;

// By code points, so an emoji is never cut in half.
function clip(text: string, max: number): string {
  return Array.from(text.trim()).slice(0, max).join("");
}

function toQuestion(raw: unknown): Question | null {
  if (!isFields(raw)) return null;
  const { question, options, multiple } = raw;
  if (typeof question !== "string" || !Array.isArray(options)) return null;

  const labels = strings(options).map((option) => clip(option, QUESTION_LIMITS.optionLength));
  const unique = [...new Set(labels.filter(Boolean))].slice(0, QUESTION_LIMITS.options);
  const text = clip(question, QUESTION_LIMITS.questionLength);
  if (!text || unique.length < 2) return null;
  if (multiple === true) return { question: text, options: unique, multiple };
  return { question: text, options: unique };
}

function parseBlock(json: string): Question[] {
  const parsed = parseJSON(json);
  const wrapped = isFields(parsed) && "questions" in parsed ? parsed.questions : parsed;
  const list: unknown[] = Array.isArray(wrapped) ? wrapped : [wrapped];
  return list
    .map(toQuestion)
    .filter((question) => question !== null)
    .slice(0, QUESTION_LIMITS.questions);
}

export function answerText(questions: Question[], picks: string[][]): string {
  if (questions.length === 1) return picks[0].join(", ");
  return questions.map((q, i) => `${q.question} — ${picks[i].join(", ")}`).join("\n");
}

/**
 * Karui's clarifying questions, asked in a block at the end of its answer. Run it on the answer alone, so a block
 * the model only thought about stays hidden. A broken block yields no questions; a block still streaming stays hidden.
 */
export function parseQuestions(answer: string): { questions: Question[]; text: string } {
  let questions: Question[] = [];
  const text = answer
    .replace(QUESTIONS_BLOCK, (_, json: string) => {
      const parsed = parseBlock(json);
      if (parsed.length) questions = parsed;
      return "";
    })
    .replace(OPEN_BLOCK, "");
  return { questions, text: text.trim() };
}
