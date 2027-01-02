import assert from "node:assert/strict";
import { synthesizeWorking } from "../lib/sanctum/working-engine";
import { getWorkingFallback } from "../lib/sanctum/oracle/fallbacks";
import { validateWorkingOutput } from "../lib/sanctum/oracle/validation";
import { buildWorkingPrompt } from "../lib/sanctum/oracle/prompts";
import type { OracleWorkingInput } from "../lib/sanctum/oracle/types";

function makeBaseInput(overrides: Partial<OracleWorkingInput> = {}): OracleWorkingInput {
  return {
    intention: "Clarity",
    effectiveIntention: "Clarity",
    approvedIngredients: [],
    fireHazardIncluded: false,
    timingCue: "general",
    ...overrides,
  };
}

const results: string[] = [];

function runTest(name: string, fn: () => void) {
  fn();
  results.push(`PASS: ${name}`);
}

// 1. Rosemary and water
runTest("Rosemary and water fallback passes validation and avoids unused items", () => {
  const synth = synthesizeWorking({
    intention: "Clarity",
    customIntention: "Clear head before work",
    selectedIngredients: ["rosemary", "water"],
  });

  assert.equal(synth.success, true);
  assert.ok(synth.working);
  const w = synth.working;

  assert.equal(w.title, "A RITUAL FOR CLEAR HEAD BEFORE WORK");
  const allSteps = w.theWorking.map((s) => `${s.title} ${s.instruction}`).join(" ");
  assert.match(allSteps, /rosemary/i);
  assert.match(allSteps, /water/i);
  assert.doesNotMatch(allSteps, /dissolve mental fatigue/i);

  assert.doesNotMatch(w.closing, /salt|candle|extinguish|flame|bay leaf/i);
  assert.match(w.closing, /compost|herb/i);
  assert.match(w.closing, /water/i);

  const fallback = getWorkingFallback(
    makeBaseInput({
      intention: "Clarity",
      customIntention: "Clear head before work",
      approvedIngredients: [
        { name: "Rosemary", category: "herb", symbolicMeaning: "Acuity", correspondenceRole: "Focus" },
        { name: "Water", category: "liquid", symbolicMeaning: "Reset", correspondenceRole: "Clarity" },
      ],
    })
  );
  const validated = validateWorkingOutput(fallback, ["Rosemary", "Water"], { timingCue: "general" });
  assert.equal(validated.valid, true, validated.error);
});

// 2. Paper and pen
runTest("Paper and pen are used as writing tools, not ceremonial dish offerings", () => {
  const synth = synthesizeWorking({
    intention: "Calm",
    customIntention: "A calm start to the day",
    selectedIngredients: [],
    customIngredients: ["Paper", "Pen"],
  });

  assert.equal(synth.success, true);
  assert.ok(synth.working);
  const w = synth.working;

  // Natural title without double article ("A RITUAL FOR A ...")
  assert.equal(w.title, "RITUAL FOR A CALM START TO THE DAY");
  assert.doesNotMatch(w.title, /^A RITUAL FOR A /i);

  const allSteps = w.theWorking.map((s) => `${s.title} ${s.instruction}`).join(" ");
  assert.match(allSteps, /paper/i);
  assert.match(allSteps, /pen/i);
  assert.match(allSteps, /write/i);
  assert.doesNotMatch(allSteps, /within the dish/i);
  assert.doesNotMatch(w.preparation.join(" "), /shallow dish/i);
  assert.doesNotMatch(w.closing, /salt|herb|compost|candle|flame|extinguish|water/i);
  assert.doesNotMatch(w.safetyNotes || "", /salt|herb|candle|fire|ingest/i);

  const fallback = getWorkingFallback(
    makeBaseInput({
      intention: "Calm",
      customIntention: "A calm start to the day",
      effectiveIntention: "Calm",
      timingCue: "morning",
      unmappedCustomIngredients: ["Paper", "Pen"],
      approvedIngredients: [
        { name: "Paper", category: "custom", symbolicMeaning: "Writing surface", correspondenceRole: "Write intention" },
        { name: "Pen", category: "custom", symbolicMeaning: "Writing tool", correspondenceRole: "Write reflection" },
      ],
    })
  );
  const validated = validateWorkingOutput(fallback, ["Paper", "Pen"], { timingCue: "morning" });
  assert.equal(validated.valid, true, validated.error);
});

// 3. Mixed standard and custom ingredients
runTest("Mixed standard and custom ingredients are all accounted for and valid", () => {
  const synth = synthesizeWorking({
    intention: "Clarity",
    customIntention: "I want to finish my project plan",
    selectedIngredients: ["rosemary", "water"],
    customIngredients: ["Paper", "Pen", "Brass Key"],
  });

  assert.equal(synth.success, true);
  assert.ok(synth.working);
  const w = synth.working;

  assert.equal(w.title, "A RITUAL TO FINISH MY PROJECT PLAN");
  const allSteps = w.theWorking.map((s) => `${s.title} ${s.instruction}`).join(" ");
  for (const name of ["Rosemary", "Water", "Paper", "Pen", "Brass Key"]) {
    assert.ok(w.youWillNeed.includes(name), `Expected ${name} in youWillNeed`);
    assert.ok(allSteps.toLowerCase().includes(name.toLowerCase()), `Expected ${name} in ritualSteps`);
  }

  const validated = validateWorkingOutput(
    {
      title: w.title,
      intentionDescription: w.intentionDescription,
      ingredientReasons: w.whyThese,
      preparationSteps: w.preparation,
      ritualSteps: w.theWorking,
      closing: w.closing,
      optionalTiming: w.optionalTiming || null,
      reflectionPrompt: w.consider,
      practicalTakeaway: w.carryThisWithYou,
      safetyNotes: w.safetyNotes || null,
      leftOutIngredients: w.leftOutIngredients,
    },
    ["Rosemary", "Water", "Paper", "Pen", "Brass Key"],
    { timingCue: "general" }
  );
  assert.equal(validated.valid, true, validated.error);
});

// 4. Explicitly unused ingredients + validation rejects Paper omitted from ritualSteps
runTest("Explicitly unused ingredients appear in leftOutIngredients and are excluded from closing", () => {
  const synth = synthesizeWorking({
    intention: "Protection",
    selectedIngredients: ["salt", "rosemary", "basil", "black_pepper", "olive_oil"],
    customIngredients: ["Bleach"],
  });

  assert.equal(synth.success, true);
  assert.ok(synth.working);
  const w = synth.working;

  const leftOutNames = (w.leftOutIngredients || []).map((l) => l.name);
  assert.ok(leftOutNames.includes("Olive Oil"), "Expected 5th catalog item in leftOutIngredients");
  assert.ok(leftOutNames.includes("Bleach"), "Expected unsafe custom item in leftOutIngredients");
  assert.ok(!w.youWillNeed.includes("Bleach"));
  assert.doesNotMatch(w.closing, /bleach|olive oil|candle|flame/i);

  // Confirm validation still strictly catches the exact production bug:
  // 'Paper' listed in ingredientReasons without an active role in ritualSteps
  const invalidOutput = {
    title: "A RITUAL FOR CLARITY",
    intentionDescription: "A grounded ritual to examine the facts clearly and choose one next step.",
    ingredientReasons: [
      { name: "Paper", correspondence: "Writing surface", reason: "To clarify intention." },
      { name: "Water", correspondence: "Clear reflection", reason: "To pause and reflect." },
    ],
    preparationSteps: ["Clear your workspace and set out a small cup of water."],
    ritualSteps: [
      { step: 1, title: "Pause", instruction: "Sit quietly and state your intention plainly." },
      { step: 2, title: "Set the Water", instruction: "Look at the still water and hold your focus steady." },
    ],
    closing: "Pour out the water and rinse the cup.",
    optionalTiming: null,
    reflectionPrompt: "What single fact are you choosing to address today?",
    practicalTakeaway: "Take one concrete step tied to your intention.",
    safetyNotes: null,
  };
  const rejected = validateWorkingOutput(invalidOutput, ["Paper", "Water"]);
  assert.equal(rejected.valid, false);
  assert.match(rejected.error || "", /Paper.*not given an active role in ritualSteps/i);
});

// 5. Smoke-free and flame-free rituals
runTest("Smoke-free and flame-free rituals keep candles unlit and respect morning timing", () => {
  const synth = synthesizeWorking({
    intention: "Calm",
    customIntention: "A calm, flame-free and smoke-free start to the day",
    selectedIngredients: ["white_candle", "rosemary"],
  });

  assert.equal(synth.success, true);
  assert.ok(synth.working);
  const w = synth.working;

  assert.equal(w.title, "RITUAL FOR A CALM, FLAME-FREE AND SMOKE-FREE START TO THE DAY");
  const combined = [
    w.preparation.join(" "),
    w.theWorking.map((s) => `${s.title} ${s.instruction}`).join(" "),
    w.closing,
    w.safetyNotes || "",
  ].join(" ");

  assert.doesNotMatch(combined, /light the wick|burning candle|extinguish|snuffer/i);
  assert.match(combined, /unlit/i);
  assert.match(combined, /flame-free|smoke-free/i);
  assert.doesNotMatch(w.optionalTiming || "", /sleep|bedtime|night/i);

  const validated = validateWorkingOutput(
    {
      title: w.title,
      intentionDescription: w.intentionDescription,
      ingredientReasons: w.whyThese,
      preparationSteps: w.preparation,
      ritualSteps: w.theWorking,
      closing: w.closing,
      optionalTiming: w.optionalTiming || null,
      reflectionPrompt: w.consider,
      practicalTakeaway: w.carryThisWithYou,
      safetyNotes: w.safetyNotes || null,
      leftOutIngredients: w.leftOutIngredients,
    },
    ["White Candle", "Rosemary"],
    { timingCue: "morning" }
  );
  assert.equal(validated.valid, true, validated.error);
});

// Prompt regression check
runTest("buildWorkingPrompt enforces explicit naming, leftOutIngredients, and paper/pen roles", () => {
  const prompt = buildWorkingPrompt(
    makeBaseInput({
      intention: "Calm",
      customIntention: "Flame-free evening reflection",
      approvedIngredients: [
        { name: "Paper", category: "custom", symbolicMeaning: "Writing surface", correspondenceRole: "Reflection" },
        { name: "Pen", category: "custom", symbolicMeaning: "Writing tool", correspondenceRole: "Writing" },
      ],
    })
  );
  assert.match(prompt, /explicitly named.*ritualSteps/i);
  assert.match(prompt, /leftOutIngredients/i);
  assert.match(prompt, /paper and pen/i);
  assert.match(prompt, /smoke-free|flame-free/i);
});

for (const line of results) {
  console.log(line);
}
console.log(`\nTotal: ${results.length} passed.`);
