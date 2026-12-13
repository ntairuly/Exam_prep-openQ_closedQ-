export type Meta = {
  uid: string;
  id: string;
  type: "MCQ" | "OPEN";
  topic: string;
  sources: number[];
  case_id: string;
};
export type Question = Meta & {
  question: string;
  number?: string;
  context: string;
  options?: { id: string; text: string }[];
};
export type Catalog = {
  banks: { id: string; title: string; selected: boolean }[];
  version: string;
  questions: Meta[];
  variants: Record<string, string[]>;
  cases: { id: string; title: string; topic: string; ids: string[] }[];
};
export type Result = {
  verdict: string;
  correct?: string[];
  feedback?: string;
  reference?: string;
  concepts?: string;
  rubric?: { criterion: string; points: number }[];
  criterion_scores?: number[];
  score?: number | null;
  max_score?: number;
  strengths?: string[];
  missing_points?: string[];
  mistakes?: string[];
};
export type Settings = {
  hasKey: boolean;
  state: string;
  enabled: boolean;
  model: string;
  models: string[];
  calls: number;
};
export type Entry = {
  answer?: string;
  status?: string;
  result?: Result;
  order?: string[];
  self?: string;
};
export type Attempt = {
  id: string;
  mode: string;
  ids: string[];
  pos: number;
  entries: Record<string, Entry>;
  exam: boolean;
  original: boolean;
  start: number;
  end?: number;
  deadline?: number;
};
export type Config = {
  topic: string;
  variant: string;
  kind: string;
  filter: string;
  caseId: string;
  count: number;
  ratio: number;
  exam: boolean;
  original: boolean;
  mins: number;
};
export type Saved = {
  config?: Record<number, Config>;
  active?: Attempt;
  history: Attempt[];
  star: string[];
  repeat: string[];
  dismissed?: string[];
  dark: boolean;
};
