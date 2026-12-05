// Reflection questions for a scenario. Stored on the project as scenario.reflection.
// Shared by the scenario editor, the player and the laptop reflection page.

export const INFLUENCE_OPTIONS = 4;

export const DEFAULT_REFLECTION = {
  confidence: { on: true, question: "How confident are you in this choice?" },
  influence: {
    on: true,
    question: "What influenced your choice most?",
    options: ["What the person said", "What I noticed in the room", "My training or coursework", "My own experience"]
  },
  afterChoice: { on: true, prompt: "Why did you choose this?" },
  atEnding: { on: true, prompt: "What would you do differently?" },
  laptop: {
    decisionPrompt: "Walk me through your thinking at this decision. What did you notice, and what else could you have done?",
    overallPrompt: "Looking back at the whole scenario, what did you learn?"
  }
};

const str = (v, fallback) => (typeof v === "string" ? v : fallback);
const bool = (v, fallback) => (typeof v === "boolean" ? v : fallback);

export function normalizeReflection(r) {
  const d = DEFAULT_REFLECTION;
  r = r || {};
  const options = Array.isArray(r.influence?.options) ? r.influence.options.slice(0, INFLUENCE_OPTIONS) : d.influence.options.slice();
  while (options.length < INFLUENCE_OPTIONS) options.push("");
  return {
    confidence: { on: bool(r.confidence?.on, d.confidence.on), question: str(r.confidence?.question, d.confidence.question) },
    influence: {
      on: bool(r.influence?.on, d.influence.on),
      question: str(r.influence?.question, d.influence.question),
      options: options.map((o) => str(o, ""))
    },
    afterChoice: { on: bool(r.afterChoice?.on, d.afterChoice.on), prompt: str(r.afterChoice?.prompt, d.afterChoice.prompt) },
    atEnding: { on: bool(r.atEnding?.on, d.atEnding.on), prompt: str(r.atEnding?.prompt, d.atEnding.prompt) },
    laptop: {
      decisionPrompt: str(r.laptop?.decisionPrompt, d.laptop.decisionPrompt),
      overallPrompt: str(r.laptop?.overallPrompt, d.laptop.overallPrompt)
    }
  };
}
