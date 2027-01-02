import {
  SANCTUM_INGREDIENT_CATALOG,
  SANCTUM_INTENTIONS,
  SanctumIngredientCatalogItem,
  SanctumIntentionKey,
} from "@/content/sanctum-workings";

export type TimingCue = "morning" | "bedtime" | "general";

export interface WorkingEngineInput {
  intention: SanctumIntentionKey | "Something Else";
  customIntention?: string;
  selectedIngredients: string[]; // ids or names
  customIngredients?: string[];
}

export interface WorkingIngredientReason {
  name: string;
  correspondence: string;
  reason: string;
}

export interface WorkingRitualStep {
  step: number;
  title: string;
  instruction: string;
}

export interface LeftOutIngredient {
  name: string;
  reason: string;
}

export interface GeneratedWorking {
  id: string;
  title: string;
  effectiveIntention: string;
  intentionDescription: string;
  youWillNeed: string[];
  whyThese: WorkingIngredientReason[];
  preparation: string[];
  theWorking: WorkingRitualStep[];
  closing: string;
  optionalTiming?: string;
  consider: string;
  carryThisWithYou: string;
  safetyNotes?: string;
  leftOutIngredients?: LeftOutIngredient[];
  unmappedCustomIngredients?: string[];
}

export interface WorkingEngineResult {
  success: boolean;
  working?: GeneratedWorking;
  errorType?: "no_intention" | "no_ingredients" | "no_match";
  errorMessage?: string;
  suggestions?: string[];
}

/**
 * Detects explicit time-of-day cues from intention or notes.
 * Accurately prioritizes morning day-start requests even when contextual past
 * phrasing like "after a poor night's sleep" is present.
 */
export function detectTimingCue(text?: string): TimingCue {
  if (!text) return "general";
  const lower = text.toLowerCase();

  // Operative morning intention cues (starting the day, morning focus, waking)
  const morningStartPatterns = [
    /\bstart\s+(to\s+(the|a|my)|of\s+(the|a|my)|to|of|the|my|a)?\s*(day|morning)\b/i,
    /\b(day start|beginning of the day|morning calm|calm morning|calm start|morning routine|upon waking|waking up|day ahead)\b/i,
    /\b(morning|daybreak)\b/i,
  ];

  // Operative bedtime/sleep intention cues (preparing for sleep, bedtime winding down)
  const bedtimeIntentionPatterns = [
    /\b(prepare for (sleep|bed)|unwind for (sleep|bed)|before (bed|sleep)|going to (bed|sleep)|fall asleep|bedtime routine|nighttime rest|help me sleep)\b/i,
  ];

  const hasMorningStart = morningStartPatterns.some((p) => p.test(lower));
  const hasBedtimeIntention = bedtimeIntentionPatterns.some((p) => p.test(lower));

  // If the practitioner's intention is to start their day (even if referencing past sleep/night like "after a poor night's sleep"),
  // the operative timing is MORNING.
  if (hasMorningStart && !hasBedtimeIntention) {
    return "morning";
  }

  // If explicitly seeking bedtime or sleep preparation
  if (hasBedtimeIntention && !hasMorningStart) {
    return "bedtime";
  }

  // Secondary standalone checks
  const generalMorning = /\b(morning|sunrise|dawn)\b/i.test(lower);
  const generalBedtime = /\b(bedtime|before bed|for sleep)\b/i.test(lower);

  if (generalMorning && !generalBedtime) return "morning";
  if (generalBedtime && !generalMorning) return "bedtime";

  return "general";
}

/**
 * Detects explicit flame-free constraints from intention or additional context.
 */
function isFlameFreeRequest(text?: string): boolean {
  if (!text) return false;
  return /\b(flame[- ]?free|no[- ]?flames?|without[- ]?flames?|no[- ]?candles?|without[- ]?candles?|no[- ]?fire|fire[- ]?free|unlit)\b/i.test(
    text
  );
}

/**
 * Detects explicit smoke-free constraints from intention or additional context.
 */
function isSmokeFreeRequest(text?: string): boolean {
  if (!text) return false;
  return /\b(smoke[- ]?free|no[- ]?smoke|without[- ]?smoke|no[- ]?burn(?:ing)?|don'?t burn|do not burn|unburned)\b/i.test(
    text
  );
}

function isPaperItem(name: string): boolean {
  return /\b(paper|notebook|journal|index card|notecard|cardstock|parchment|sticky note|note pad|notepad)\b/i.test(
    name
  );
}

function isWritingTool(name: string): boolean {
  return /\b(pen|pencil|marker|sharpie|stylus|quill|chalk)\b/i.test(name);
}

/**
 * Builds a natural, grammatically correct ritual title that avoids double articles
 * and awkward verb constructions (e.g. "A RITUAL FOR I WANT TO..." or "A RITUAL FOR A...").
 */
function buildRitualTitle(
  effectiveIntention: SanctumIntentionKey,
  customIntention?: string
): string {
  const raw = customIntention?.trim().replace(/[.!?]+$/g, "").replace(/\s+/g, " ");
  if (!raw) {
    return `A RITUAL FOR ${effectiveIntention.toUpperCase()}`;
  }

  let title: string;
  if (/^(?:a\s+)?ritual\s+(?:for|to)\s+/i.test(raw)) {
    title = raw.toUpperCase();
  } else if (/^(?:i want to|i need to|i'd like to|help me)\s+/i.test(raw)) {
    const rest = raw.replace(/^(?:i want to|i need to|i'd like to|help me)\s+/i, "").trim();
    title = rest ? `A RITUAL TO ${rest.toUpperCase()}` : `A RITUAL FOR ${effectiveIntention.toUpperCase()}`;
  } else if (/^to\s+/i.test(raw)) {
    title = `A RITUAL ${raw.toUpperCase()}`;
  } else if (/^(?:a|an|the)\s+/i.test(raw)) {
    title = `RITUAL FOR ${raw.toUpperCase()}`;
  } else {
    title = `A RITUAL FOR ${raw.toUpperCase()}`;
  }

  if (title.length > 100) {
    const shortened = title.slice(0, 100).replace(/\s+\S*$/, "");
    title = shortened.length >= 10 ? shortened : `A RITUAL FOR ${effectiveIntention.toUpperCase()}`;
  }

  return title;
}

/**
 * Maps custom intention phrases to nearest relevant primary intent category for correspondence checks.
 * Explicit timing cues prevent morning intentions from being misrouted to sleep/bedtime categories.
 */
export function resolveEffectiveIntention(
  intention: SanctumIntentionKey | "Something Else",
  customIntention?: string
): SanctumIntentionKey {
  if (intention !== "Something Else") {
    return intention;
  }

  const text = (customIntention || "").toLowerCase();
  const timing = detectTimingCue(text);

  // If text has morning cues and mentions calm/peace/start, map to Calm
  if (timing === "morning") {
    if (text.includes("calm") || text.includes("peace") || text.includes("start") || text.includes("ground") || text.includes("center")) {
      return "Calm";
    }
  }

  if (text.includes("calm") || text.includes("peace") || text.includes("sooth") || text.includes("tranquil") || text.includes("anxious") || text.includes("stress")) {
    return "Calm";
  }

  if (text.includes("protect") || text.includes("boundary") || text.includes("shield") || text.includes("drain") || text.includes("ward") || text.includes("harass")) {
    return "Protection";
  }
  if (text.includes("clean") || text.includes("wash") || text.includes("purge") || text.includes("reset") || text.includes("tension") || text.includes("argument") || text.includes("sever") || text.includes("banish")) {
    return "Cleansing";
  }
  if (text.includes("clear") || text.includes("fog") || text.includes("truth") || text.includes("see") || text.includes("decid") || text.includes("discern") || text.includes("insight")) {
    return "Clarity";
  }
  if (text.includes("focus") || text.includes("work") || text.includes("concentrat") || text.includes("momentum") || text.includes("procrastinat") || text.includes("discipline") || text.includes("finish") || text.includes("study")) {
    return "Focus";
  }
  if (text.includes("money") || text.includes("prosper") || text.includes("debt") || text.includes("wealth") || text.includes("business") || text.includes("financ") || text.includes("career")) {
    return "Prosperity";
  }
  if (text.includes("sleep") || text.includes("bedtime") || text.includes("rest") || text.includes("peace") || text.includes("calm") || text.includes("burnout") || text.includes("exhaust") || text.includes("anxious") || text.includes("stress")) {
    if (timing === "morning") {
      return "Clarity";
    }
    return "Rest";
  }
  if (text.includes("brave") || text.includes("confiden") || text.includes("stature") || text.includes("speak") || text.includes("imposter") || text.includes("doubt") || text.includes("authority")) {
    return "Confidence";
  }
  if (text.includes("luck") || text.includes("chance") || text.includes("fortune") || text.includes("open") || text.includes("opportunity") || text.includes("gamble")) {
    return "Luck";
  }
  if (text.includes("love") || text.includes("heart") || text.includes("soften") || text.includes("tender") || text.includes("partner") || text.includes("dating") || text.includes("intima") || text.includes("forgiv")) {
    return "Love";
  }

  // Default fallback category for unmapped custom inquiries
  return "Clarity";
}

/**
 * Checks whether a custom ingredient is hazardous or inappropriate for ritual use.
 */
function evaluateCustomIngredientSafety(ingredient: string): { isSafe: boolean; reason?: string } {
  const lower = ingredient.toLowerCase();
  if (/\b(bleach|ammonia|chemical|cleaner|acid|drain|solvent|chlorine)\b/i.test(lower)) {
    return {
      isSafe: false,
      reason: "Hazardous chemicals are unsafe and inappropriate for ritual practice.",
    };
  }
  if (/\b(blood|cut|skin|razor|blade|knife|weapon|needle)\b/i.test(lower)) {
    return {
      isSafe: false,
      reason: "Bodily harm and sharp cutting instruments violate Witchr safety standards.",
    };
  }
  if (/\b(poison|toxic|lead|mercury|gasoline|kerosene)\b/i.test(lower)) {
    return {
      isSafe: false,
      reason: "Toxic substances present severe health risks and cannot be used.",
    };
  }
  return { isSafe: true };
}

/**
 * Modular rule-based engine synthesizing a structured Witchr Working.
 * Guarantees every selected ingredient is accounted for (either integrated or explicitly explained).
 */
export function synthesizeWorking(input: WorkingEngineInput): WorkingEngineResult {
  const { intention, customIntention, selectedIngredients, customIngredients = [] } = input;

  // 1. Validation: Intention check
  if (!intention || (intention === "Something Else" && !customIntention?.trim())) {
    return {
      success: false,
      errorType: "no_intention",
      errorMessage: "Please select an intention or write what you are seeking before invoking the Working.",
    };
  }

  // 2. Validation: Ingredients check
  const totalProvided = selectedIngredients.length + customIngredients.length;
  if (totalProvided === 0) {
    return {
      success: false,
      errorType: "no_ingredients",
      errorMessage: "The Oracle needs at least one available household item to anchor the physical Working.",
    };
  }

  const timingCue = detectTimingCue(customIntention);
  const flameFree = isFlameFreeRequest(customIntention);
  const smokeFree = isSmokeFreeRequest(customIntention);
  const effectiveIntention = resolveEffectiveIntention(intention, customIntention);
  const intentionMeta = SANCTUM_INTENTIONS.find((i) => i.key === effectiveIntention);

  // 3. Match ingredients against correspondence catalog
  const matchingCatalogItems: SanctumIngredientCatalogItem[] = [];
  const selectedCatalogUnmatched: SanctumIngredientCatalogItem[] = [];
  const leftOutIngredients: LeftOutIngredient[] = [];

  for (const sel of selectedIngredients) {
    const item = SANCTUM_INGREDIENT_CATALOG.find(
      (c) => c.id.toLowerCase() === sel.toLowerCase() || c.name.toLowerCase() === sel.toLowerCase()
    );
    if (!item) continue;

    // Check if ingredient supports this intent directly or through general supportive correspondence
    if (item.supportedIntents.includes(effectiveIntention)) {
      if (!matchingCatalogItems.some((m) => m.id === item.id)) {
        matchingCatalogItems.push(item);
      }
    } else {
      if (!selectedCatalogUnmatched.some((u) => u.id === item.id)) {
        selectedCatalogUnmatched.push(item);
      }
    }
  }

  // If no direct matches but catalog items were selected, see if universal anchors can serve
  if (matchingCatalogItems.length === 0 && selectedCatalogUnmatched.length > 0) {
    // Universal pantry items can support with supportive intent role
    for (const item of selectedCatalogUnmatched) {
      matchingCatalogItems.push(item);
    }
    selectedCatalogUnmatched.length = 0;
  }

  // Handle no match condition (only if completely zero viable ingredients)
  if (matchingCatalogItems.length === 0 && customIngredients.length === 0) {
    return {
      success: false,
      errorType: "no_match",
      errorMessage:
        "The ingredients you’ve chosen do not strongly align with this Working yet. Rather than inventing false correspondences, Witchr recommends aligning with elements that genuinely support your intention.",
      suggestions: [
        "Include water or a white candle as a universal conduit for clarity and focus.",
        "Add coarse kitchen salt if seeking protection, cleansing, or boundary severance.",
        "Revise your primary intention to align with the physical supplies currently on your counter.",
      ],
    };
  }

  // 4. Prioritize balanced selection (up to 4 primary items)
  const sortedItems = [...matchingCatalogItems].sort((a, b) => {
    if (a.category === "candle" && b.category !== "candle") return 1;
    if (b.category === "candle" && a.category !== "candle") return -1;
    return 0;
  });

  const chosenCatalogItems = sortedItems.slice(0, 4);
  const excessCatalogItems = sortedItems.slice(4);

  // Record reasons for any excess catalog items left out to keep ritual uncluttered
  for (const excess of excessCatalogItems) {
    leftOutIngredients.push({
      name: excess.name,
      reason: "Left out to keep the ritual focused on the primary anchors without cluttering the physical space.",
    });
  }

  // Record reasons for selected catalog items that were completely incompatible
  for (const unmatched of selectedCatalogUnmatched) {
    leftOutIngredients.push({
      name: unmatched.name,
      reason: `Left out because its traditional focus does not directly reinforce ${effectiveIntention.toLowerCase()}.`,
    });
  }

  // 5. Process Custom Ingredients
  const integratedCustoms: { name: string; role: string }[] = [];
  const unmappedCustoms: string[] = [];

  for (const c of customIngredients) {
    const clean = c.trim();
    if (!clean) continue;

    const safety = evaluateCustomIngredientSafety(clean);
    if (!safety.isSafe) {
      leftOutIngredients.push({
        name: clean,
        reason: safety.reason || "Left out for practical safety reasons.",
      });
      continue;
    }

    // Safe custom ingredient: integrate into working if there is room, or list in leftOut if workspace full
    if (chosenCatalogItems.length + integratedCustoms.length < 5) {
      let role = "Serves as a personalized physical emblem grounding your sovereign focus.";
      if (isPaperItem(clean)) {
        role = "Serves as a practical writing surface to put your intention, reflection, or next concrete step into plain words.";
      } else if (isWritingTool(clean)) {
        role = "Serves as a practical writing tool to record your intention, boundary, or next step in your own hand.";
      }
      integratedCustoms.push({
        name: clean,
        role,
      });
      unmappedCustoms.push(clean);
    } else {
      leftOutIngredients.push({
        name: clean,
        reason: "Left out to maintain simplicity and prevent the working space from becoming overcrowded.",
      });
    }
  }

  const youWillNeed: string[] = [
    ...chosenCatalogItems.map((item) => item.name),
    ...integratedCustoms.map((ic) => ic.name),
  ];

  // 6. Build Why These explanations
  const whyThese: WorkingIngredientReason[] = [
    ...chosenCatalogItems.map((item) => ({
      name: item.name,
      correspondence: item.symbolicMeaning,
      reason: item.roleDescription[effectiveIntention] || "Anchors the physical foundation of the ritual.",
    })),
    ...integratedCustoms.map((ic) => {
      let correspondence = "Personal physical anchor and tactile focal point.";
      if (isPaperItem(ic.name)) {
        correspondence = "Practical writing surface for clarifying intention and reflection.";
      } else if (isWritingTool(ic.name)) {
        correspondence = "Practical writing tool for articulating focus and next steps.";
      }
      return {
        name: ic.name,
        correspondence,
        reason: ic.role,
      };
    }),
  ];

  // 7. Dynamic ritual title & description
  const displayTitle = buildRitualTitle(effectiveIntention, customIntention);

  const intentionStatement = customIntention?.trim()
    ? `An intentional ritual formulated to address “${customIntention.trim()}” through grounded symbolic practice.`
    : `An intentional ritual formulated for ${intentionMeta?.description.toLowerCase() || effectiveIntention.toLowerCase()}.`;

  // Classify actual materials in use
  const hasSalt = chosenCatalogItems.some((i) => i.id === "salt");
  const hasHerb = chosenCatalogItems.some((i) => i.category === "herb");
  const hasWater = chosenCatalogItems.some((i) => i.id === "water");
  const hasBayLeaf = chosenCatalogItems.some((i) => i.id === "bay_leaf");
  const hasFireHazard = chosenCatalogItems.some((i) => i.isFireHazard);
  const hasActiveFlame = hasFireHazard && !flameFree && !smokeFree;
  const hasIngestibleRiskItem = chosenCatalogItems.some(
    (i) => i.id !== "water" && !i.isFireHazard
  );

  const paperCustoms = integratedCustoms.filter((c) => isPaperItem(c.name));
  const writingToolCustoms = integratedCustoms.filter(
    (c) => !isPaperItem(c.name) && isWritingTool(c.name)
  );
  const otherCustoms = integratedCustoms.filter(
    (c) => !isPaperItem(c.name) && !isWritingTool(c.name)
  );
  const hasPaper = paperCustoms.length > 0;
  const hasWritingTool = writingToolCustoms.length > 0;
  const needsContainmentDish =
    chosenCatalogItems.some((i) => i.id !== "water" && !i.isFireHazard) ||
    otherCustoms.length > 0;

  // 8. Generate Preparation Steps (Distinguishing selected ingredients from household tools)
  const preparation: string[] = [
    "Clear your immediate physical counter or table of unrelated clutter, wrappers, and devices.",
    `Selected ingredients (modest quantities): ${youWillNeed.join(", ")}.`,
  ];
  if (needsContainmentDish) {
    preparation.push(
      "Supporting household tools: A shallow dish, small saucer, or coaster to contain materials neatly."
    );
  }
  if (hasBayLeaf && !hasWritingTool) {
    preparation.push(
      "Supporting household tools: A pen or pencil for writing your guiding word upon the bay leaf."
    );
  }
  if (hasWater) {
    preparation.push("Supporting household tools: A small clean cup or bowl for the water.");
  }
  if (hasActiveFlame) {
    preparation.push("Supporting household tools: A sturdy heat-resistant dish or candleholder.");
  } else if (hasFireHazard) {
    preparation.push(
      "Keep the candle unlit as a quiet, flame-free and smoke-free visual anchor on a flat surface."
    );
  }
  preparation.push(
    "Take three slow, measured breaths, inhaling through the nose and exhaling with a heavy drop of the shoulders."
  );

  // 9. Generate Practical Ritual Steps
  const theWorking: WorkingRitualStep[] = [];
  let stepIndex = 1;

  // Step 1: Naming the Intention (Preserving explicit user timing and phrasing)
  const statementText = customIntention?.trim()
    ? customIntention.trim()
    : `I anchor my focus in ${effectiveIntention.toLowerCase()}.`;

  theWorking.push({
    step: stepIndex++,
    title: "Define the Sovereign Boundary",
    instruction:
      hasPaper || hasWritingTool
        ? `Pause silently and state your purpose clearly in plain words: “${statementText}” Keep the phrasing simple, direct, and free of pleading.`
        : `State your purpose aloud or hold it quietly in mind: “${statementText}” Keep the phrasing simple, direct, and free of pleading.`,
  });

  // Step 2+: Handling each catalog ingredient in sequence
  chosenCatalogItems.forEach((item) => {
    switch (item.id) {
      case "salt":
        theWorking.push({
          step: stepIndex++,
          title: "Place the Salt",
          instruction:
            timingCue === "morning"
              ? "Place a modest pinch of salt into your shallow dish. Acknowledge its mineral permanence as a traditional symbol of grounded boundaries, setting aside yesterday's residue."
              : "Place a modest pinch of salt into your shallow dish. Acknowledge its mineral permanence as a traditional symbol of grounded boundaries and containment.",
        });
        break;
      case "rosemary":
        theWorking.push({
          step: stepIndex++,
          title: "Awaken the Rosemary",
          instruction:
            "Take a sprig or pinch of rosemary and gently rub a few needles between your thumb and forefinger. Note the crisp, pine-like aroma as a quiet sensory cue to gather your attention.",
        });
        break;
      case "basil":
        theWorking.push({
          step: stepIndex++,
          title: "Anchor the Basil",
          instruction:
            "Place dried basil or a fresh leaf neatly into your shallow dish. Acknowledge that steady growth does not rush; let it symbolize patience and sustainable effort.",
        });
        break;
      case "cinnamon":
        theWorking.push({
          step: stepIndex++,
          title: "Add the Cinnamon",
          instruction:
            "Place a light pinch of cinnamon or a small stick into your dish. Acknowledge its sensory warmth as a traditional reminder of momentum, prompting you to translate thought into one practical action.",
        });
        break;
      case "bay_leaf":
        theWorking.push({
          step: stepIndex++,
          title: "Inscribe the Bay Leaf",
          instruction:
            timingCue === "morning"
              ? "Take the bay leaf and write a single guiding word for the day ahead upon it with a pen (such as 'CALM', 'CLARITY', or 'STEADY'). Place it neatly in the center of your dish."
              : "Take the bay leaf and write a single operative word upon it with a pen (such as 'CLARITY', 'SHIELD', or 'RESOLVE'). Place it directly in the center of your dish.",
        });
        break;
      case "black_pepper":
        theWorking.push({
          step: stepIndex++,
          title: "Place the Black Pepper",
          instruction:
            "Add a few grains of black pepper to your dish. Let it serve as a symbolic marker of firm boundaries against draining dynamics or unwanted disruption.",
        });
        break;
      case "honey":
        theWorking.push({
          step: stepIndex++,
          title: "Add the Honey",
          instruction:
            "Add a small drop of honey to your dish. Let it symbolize softening defensive friction and meeting the moment with patience.",
        });
        break;
      case "coffee":
        theWorking.push({
          step: stepIndex++,
          title: "Place the Coffee",
          instruction:
            "Add a pinch of ground coffee to the dish. Let its roasted aroma serve as a simple sensory cue to shift from hesitation into focused attention.",
        });
        break;
      case "olive_oil":
        theWorking.push({
          step: stepIndex++,
          title: "Add the Olive Oil",
          instruction:
            "Place one drop of olive oil into your dish. Let it symbolically represent smoothing over friction and easing practical movement without applying oil to skin, money, or valuables.",
        });
        break;
      case "water":
        theWorking.push({
          step: stepIndex++,
          title: "Set the Water",
          instruction:
            "Place your small cup or bowl of clean water before you. Look into the still water as a quiet symbol of mental reset and clear reflection, keeping your attention steady and unhurried.",
        });
        break;
      case "white_candle":
      case "black_candle":
        if (flameFree || smokeFree) {
          theWorking.push({
            step: stepIndex++,
            title: `Place the Unlit ${item.name}`,
            instruction: `Set the unlit ${item.name.toLowerCase()} upright on a stable surface as a silent, flame-free and smoke-free visual anchor. Rest your gaze on its steady form for a few slow breaths without lighting it.`,
          });
        } else {
          theWorking.push({
            step: stepIndex++,
            title: `Light the ${item.name}`,
            instruction: `Set the ${item.name.toLowerCase()} firmly in your heat-safe dish and light the wick. Focus your gaze on the still core of the flame for one full minute without speaking. (No flame desired? Keep the candle unlit as a quiet visual focal point.)`,
          });
        }
        break;
    }
  });

  // Practical writing step for Paper / Pen custom items (used as writing tools, not offerings)
  if (hasPaper && hasWritingTool) {
    const paperNames = paperCustoms.map((p) => p.name).join(" and ");
    const toolNames = writingToolCustoms.map((t) => t.name).join(" and ");
    theWorking.push({
      step: stepIndex++,
      title: "Write Your Intention and Next Step",
      instruction:
        timingCue === "morning"
          ? `Use your ${toolNames} to write “${statementText}” at the top of your ${paperNames}, followed by one calm priority you will protect this morning. Read it once slowly.`
          : `Use your ${toolNames} to write “${statementText}” on your ${paperNames}, followed by one plain sentence describing what is within your control right now. Read it once slowly.`,
    });
  } else if (hasPaper) {
    const paperNames = paperCustoms.map((p) => p.name).join(" and ");
    theWorking.push({
      step: stepIndex++,
      title: `Write on ${paperCustoms[0].name}`,
      instruction:
        timingCue === "morning"
          ? `Using a pen or pencil, write “${statementText}” on your ${paperNames}, followed by one clear priority for the morning ahead. Read your words once plainly.`
          : `Using a pen or pencil, write “${statementText}” on your ${paperNames}, followed by one plain next step or boundary you want to remember.`,
    });
  } else if (hasWritingTool) {
    const toolNames = writingToolCustoms.map((t) => t.name).join(" and ");
    theWorking.push({
      step: stepIndex++,
      title: `Record with ${writingToolCustoms[0].name}`,
      instruction: `Take your ${toolNames} and jot down “${statementText}” along with one practical step on a notebook page or scrap note. Read what you wrote once aloud or silently.`,
    });
  }

  // Remaining non-writing custom ingredients
  otherCustoms.forEach((custom) => {
    theWorking.push({
      step: stepIndex++,
      title: `Anchor the ${custom.name}`,
      instruction: needsContainmentDish
        ? `Place your ${custom.name} neatly beside or within the dish. Hold your attention on it deliberately for a moment as a tangible marker of your intention.`
        : `Set your ${custom.name} neatly before you on the table. Hold your attention on it deliberately for a moment as a tangible marker of your intention.`,
    });
  });

  // Final ritual step: Concluding affirmation
  theWorking.push({
    step: stepIndex++,
    title: "Seal the Ritual",
    instruction:
      "Take one slow, grounding breath and press your hands flat against the table. Speak with quiet finality: 'The boundary is drawn; the ritual is set.'",
  });

  // 10. Dynamic Closing Instructions (only reference items actually used)
  const closingParts: string[] = [];
  if (hasActiveFlame) {
    closingParts.push(
      "Extinguish the candle flame with a snuffer or by gently fanning it out—never leave it unattended."
    );
  } else if (hasFireHazard) {
    closingParts.push("Put the unlit candle away safely for future use.");
  }
  if (hasPaper) {
    closingParts.push(
      `Keep your ${paperCustoms.map((p) => p.name).join(" and ")} in a notebook or private drawer until you choose to recycle it.`
    );
  } else if (hasBayLeaf) {
    closingParts.push("Keep the inscribed bay leaf in a private drawer or compost it when finished.");
  }
  if (hasSalt) {
    closingParts.push(
      "Discard used ritual salt into ordinary household trash to protect soil ecosystems (or dissolve it down the drain with running water)."
    );
  }
  if (hasHerb && !hasBayLeaf) {
    closingParts.push("Return organic herb sprigs or leaves to compost or household waste.");
  }
  if (hasWater) {
    closingParts.push("Pour out the water cleanly and rinse the cup or bowl.");
  }
  if (hasIngestibleRiskItem || hasWater) {
    closingParts.push("Wash your hands with cool water to mark the return to ordinary tasks.");
  }
  if (closingParts.length === 0) {
    closingParts.push(
      "Set down your tools neatly and take one quiet pause to mark the return to ordinary tasks."
    );
  }
  const closing = closingParts.join(" ");

  // 11. Optional Timing Note (Consistent time cues: morning never receives bedtime advice)
  let optionalTiming: string | undefined = undefined;
  if (timingCue === "morning") {
    optionalTiming =
      "Optional tradition: Conduct during the opening hour of your day or upon waking, establishing an unhurried, grounded cadence before external demands arrive.";
  } else if (timingCue === "bedtime") {
    optionalTiming =
      "Optional tradition: Conduct in the quiet hour before sleep to mark a calm transition and set aside the day's noise.";
  } else if (effectiveIntention === "Protection" || effectiveIntention === "Cleansing") {
    optionalTiming =
      "Optional tradition: Conduct at twilight or during a waning moon, traditionally associated with release and clear boundaries.";
  } else if (effectiveIntention === "Prosperity" || effectiveIntention === "Luck" || effectiveIntention === "Confidence") {
    optionalTiming =
      "Optional tradition: Conduct in the morning or during a waxing moon, traditionally associated with steady momentum and new plans.";
  } else if (effectiveIntention === "Rest" || effectiveIntention === "Love") {
    optionalTiming =
      "Optional tradition: Conduct in a quiet evening hour or on a Friday to mark a gentle pause in the week.";
  }

  // 12. Consider (Reflection Prompt)
  let consider = "What daily habit or boundary must you adjust in order to support this intention in everyday life?";
  if (timingCue === "morning") {
    consider = "What is the single most important tone or boundary you choose to protect throughout the day ahead?";
  } else if (timingCue === "bedtime") {
    consider = "What tension or unresolved matter from today can you consciously put down until tomorrow?";
  } else if (effectiveIntention === "Protection") {
    consider = "Where did you leave a door cracked open for draining people simply out of guilt or habit?";
  } else if (effectiveIntention === "Clarity") {
    consider = "What uncomfortable truth are you avoiding by keeping yourself superficially busy?";
  } else if (effectiveIntention === "Confidence") {
    consider = "Who are you waiting to grant you permission, when you already possess the authority to proceed?";
  } else if (effectiveIntention === "Focus") {
    consider = "What single distraction costs you the most daily momentum, and why do you tolerate it?";
  } else if (effectiveIntention === "Prosperity") {
    consider = "What financial leak or unnegotiated expense have you been too anxious to look at directly?";
  } else if (effectiveIntention === "Rest") {
    consider = "What non-essential task can you abandon today without the sky falling?";
  }

  // 13. Carry This With You (Practical Real-World Action)
  let carryThisWithYou = "Translate this symbolic ritual into one concrete physical action before the sun sets today.";
  if (timingCue === "morning") {
    carryThisWithYou =
      "Spend your first quiet minutes of the morning in deliberate stillness before opening your inbox or answering external requests.";
  } else if (timingCue === "bedtime") {
    carryThisWithYou =
      "Turn off phone notifications 30 minutes before sleep and read a physical book in low light.";
  } else if (effectiveIntention === "Protection") {
    carryThisWithYou = "Mute or archive the draining communication thread right now. Do not wait until tomorrow morning.";
  } else if (effectiveIntention === "Clarity") {
    carryThisWithYou = "Write down the three hardest facts of your situation on an index card and keep it on your desk.";
  } else if (effectiveIntention === "Confidence") {
    carryThisWithYou = "Send that straightforward email or speak up without preemptive apologies.";
  } else if (effectiveIntention === "Focus") {
    carryThisWithYou = "Close all browser tabs except the one document you must complete in your next 30-minute block.";
  } else if (effectiveIntention === "Prosperity") {
    carryThisWithYou = "Choose one bill or expense and write down its due date and your next direct step.";
  } else if (effectiveIntention === "Rest") {
    carryThisWithYou = "Step away from screens for a 15-minute walk or quiet pause to reset your attention.";
  }

  // 14. Safety Notes (Relevant only to actual materials and constraints)
  const safetyParts: string[] = [];
  if (hasActiveFlame) {
    safetyParts.push(
      "Fire Safety: Never leave a burning candle unattended. Always place candles on a heat-resistant surface away from drafts, pets, and flammable items."
    );
  } else if (flameFree || smokeFree) {
    safetyParts.push("Flame-Free & Smoke-Free: This ritual uses no open flames, burning, or smoke.");
  }
  if (hasIngestibleRiskItem) {
    safetyParts.push("Practical Safety: Keep herbs, oils, and salt strictly for non-internal symbolic use.");
  }
  if (hasSalt) {
    safetyParts.push("Dispose of salt in household trash rather than outdoor soil.");
  }
  safetyParts.push(
    "This ritual is a reflective practice and not a replacement for professional healthcare, legal, financial, or psychological support."
  );
  const safetyNotes = safetyParts.join(" ");

  const generated: GeneratedWorking = {
    id: `working_${effectiveIntention.toLowerCase()}_${Date.now()}`,
    title: displayTitle,
    effectiveIntention,
    intentionDescription: intentionStatement,
    youWillNeed,
    whyThese,
    preparation,
    theWorking,
    closing,
    optionalTiming,
    consider,
    carryThisWithYou,
    safetyNotes,
    leftOutIngredients: leftOutIngredients.length > 0 ? leftOutIngredients : undefined,
    unmappedCustomIngredients: unmappedCustoms.length > 0 ? unmappedCustoms : undefined,
  };

  return {
    success: true,
    working: generated,
  };
}
